import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AccessScope, PermissionGrant, Principal } from '../governance/contracts.js';
import { authorize } from '../governance/authorization.js';
import { scopeKey } from './database.js';

// Envío proactivo por WhatsApp con aprobación humana previa, sin abrir una segunda sesión de
// Baileys ni exponer un endpoint nuevo: quien ya obtuvo la aprobación (hoy Muse en su chat con
// Adrian, vía el comando local whatsapp-send-approved) encola el texto EXACTO aprobado y el
// puente que ya corre en el servicio lo despacha por el mismo socket con el que responde DMs.
// La aprobación queda atada por hash al destinatario y a los mensajes: si la fila se altera
// después de aprobada, el hash deja de empatar y no se envía nada. Sin reintentos automáticos:
// un fallo a mitad de una secuencia de mensajes cortos podría duplicar los que sí salieron, así
// que el estado queda 'failed' con los ids ya entregados para que un humano decida.

export const whatsappBridgePrincipal = { kind: 'service' as const, id: 'whatsapp-bridge' };

const JID_PATTERN = /^[0-9]{5,20}@(s\.whatsapp\.net|lid|g\.us)$/;
const MAX_APPROVAL_AGE_MS = 24 * 60 * 60 * 1000;

export const WhatsAppApprovedSendInput = z.object({
  recipientJid: z.string().trim().regex(JID_PATTERN, 'JID de WhatsApp inválido'),
  recipientLabel: z.string().trim().min(1).max(120),
  messages: z.array(z.string().trim().min(1).max(2000)).min(1).max(10),
  requestedBy: Principal,
  approval: z.object({
    approvedBy: Principal.refine((v) => v.kind === 'human', 'El aprobador debe ser humano'),
    approvedAt: z.iso.datetime({ offset: true }),
    source: z.string().trim().min(1).max(80),
    note: z.string().trim().min(1).max(500).optional(),
  }).strict(),
  idempotencyKey: z.string().trim().min(8).max(120),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
  // Envio programado: el puente no despacha antes de esta hora (ej. aprobar de madrugada
  // y enviar a las 8:00). Debe caer dentro de la vigencia de la aprobacion.
  sendAfter: z.iso.datetime({ offset: true }).optional(),
}).strict();
export type WhatsAppApprovedSendInput = z.infer<typeof WhatsAppApprovedSendInput>;

export type WhatsAppOutboxStatus = 'approved' | 'sending' | 'sent' | 'failed' | 'expired';

export interface WhatsAppOutboxRecord {
  id: string;
  status: WhatsAppOutboxStatus;
  recipientLabel: string;
  recipientMasked: string;
  providerMessageIds: string[];
  lastError: string | null;
  createdAt: string;
  sendAfter: string | null;
  sentAt: string | null;
}

export function maskJid(jid: string): string {
  const [user, domain] = jid.split('@');
  return `...${(user ?? '').slice(-4)}@${domain ?? '?'}`;
}

export function whatsappContentHash(recipientJid: string, messages: string[]): string {
  return createHash('sha256').update(JSON.stringify({ recipientJid, messages })).digest('hex');
}

// Valida la vigencia de la aprobación y devuelve el vencimiento efectivo del envío. Una
// aprobación vieja no autoriza un envío nuevo: máximo 24 h entre que el humano aprobó el texto
// exacto y que el puente lo despacha.
export function validateApprovedSend(input: WhatsAppApprovedSendInput, now: Date): { expiresAt: Date; sendAfter: Date | null } {
  const approvedAt = Date.parse(input.approval.approvedAt);
  if (approvedAt > now.getTime() + 5 * 60 * 1000) throw new Error('La aprobación está fechada en el futuro');
  if (now.getTime() - approvedAt > MAX_APPROVAL_AGE_MS) throw new Error('La aprobación venció (más de 24 h); se requiere una nueva');
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : new Date(approvedAt + MAX_APPROVAL_AGE_MS);
  if (expiresAt.getTime() <= now.getTime()) throw new Error('El envío ya venció antes de encolarse');
  if (expiresAt.getTime() > approvedAt + MAX_APPROVAL_AGE_MS) {
    throw new Error('El vencimiento no puede pasar de 24 h desde la aprobación');
  }
  const sendAfter = input.sendAfter ? new Date(input.sendAfter) : null;
  if (sendAfter && sendAfter.getTime() >= expiresAt.getTime()) {
    throw new Error('La hora programada debe caer antes del vencimiento de la aprobacion');
  }
  return { expiresAt, sendAfter };
}

type OutboxRow = {
  id: string; scope: unknown; recipient_jid: string; recipient_label: string;
  messages: unknown; content_hash: string; status: WhatsAppOutboxStatus;
  requested_by: unknown; approved_by: unknown; approval_source: string;
  provider_message_ids: unknown; last_error: string | null;
  created_at: Date; send_after: Date | null; sent_at: Date | null;
};

function shape(row: OutboxRow): WhatsAppOutboxRecord {
  return {
    id: row.id,
    status: row.status,
    recipientLabel: row.recipient_label,
    recipientMasked: maskJid(row.recipient_jid),
    providerMessageIds: Array.isArray(row.provider_message_ids) ? row.provider_message_ids as string[] : [],
    lastError: row.last_error,
    createdAt: row.created_at.toISOString(),
    sendAfter: row.send_after?.toISOString() ?? null,
    sentAt: row.sent_at?.toISOString() ?? null,
  };
}

async function audit(pool: Pool, scope: AccessScope, event: string, details: Record<string, unknown>) {
  await pool.query(
    'INSERT INTO veridis_runtime_v1.audit(run_id,scope_key,data) VALUES(NULL,$1,$2)',
    [scopeKey(scope), { principal: whatsappBridgePrincipal, event, ...details }],
  ).catch(() => undefined);
}

// El aprobador debe poder decidir aprobaciones y comunicar hacia afuera, y el puente debe
// tener external.communicate: se verifica al encolar y otra vez al despachar, para que revocar
// un grant entre la aprobación y el envío sí detenga el mensaje.
async function assertGrants(pool: Pool, scope: AccessScope, approvedBy: Principal, now: Date) {
  const rows = await pool.query('SELECT data FROM veridis_runtime_v1.grants WHERE scope_key=$1', [scopeKey(scope)]);
  const grants = rows.rows.map((r) => PermissionGrant.parse((r as { data: unknown }).data));
  const resource = { type: 'workflow', id: 'office-pilot', scope };
  const check = (principal: Principal, operation: 'approval.decide' | 'external.communicate') =>
    authorize(
      { schemaVersion: 1, runId: randomUUID(), correlationId: randomUUID(), scope, principal },
      operation, resource, grants, now,
    ).allowed;
  if (!check(approvedBy, 'approval.decide')) throw new Error(`El aprobador ${approvedBy.id} no tiene approval.decide vigente`);
  if (!check(approvedBy, 'external.communicate')) throw new Error(`El aprobador ${approvedBy.id} no tiene external.communicate vigente`);
  if (!check(whatsappBridgePrincipal, 'external.communicate')) {
    throw new Error('whatsapp-bridge no tiene external.communicate vigente; aprovisiónalo antes de enviar');
  }
}

export async function enqueueApprovedWhatsAppSend(
  pool: Pool, scopeInput: AccessScope, rawInput: unknown, now = new Date(),
): Promise<WhatsAppOutboxRecord & { duplicate: boolean }> {
  const scope = AccessScope.parse(scopeInput);
  const input = WhatsAppApprovedSendInput.parse(rawInput);
  const { expiresAt, sendAfter } = validateApprovedSend(input, now);
  await assertGrants(pool, scope, input.approval.approvedBy, now);
  const contentHash = whatsappContentHash(input.recipientJid, input.messages);
  const inserted = await pool.query<OutboxRow>(
    `INSERT INTO veridis_runtime_v1.whatsapp_outbox
       (id, scope_key, scope, recipient_jid, recipient_label, messages, content_hash, status,
        requested_by, approved_by, approval_source, approval_note, approved_at, expires_at, send_after, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'approved',$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING *`,
    [
      randomUUID(), scopeKey(scope), scope, input.recipientJid, input.recipientLabel,
      JSON.stringify(input.messages), contentHash, input.requestedBy, input.approval.approvedBy,
      input.approval.source, input.approval.note ?? null, input.approval.approvedAt,
      expiresAt.toISOString(), sendAfter?.toISOString() ?? null, input.idempotencyKey,
    ],
  );
  if (inserted.rows[0]) {
    await audit(pool, scope, 'whatsapp.send.approved', {
      outboxId: inserted.rows[0].id, recipientLabel: input.recipientLabel,
      recipientMasked: maskJid(input.recipientJid), messageCount: input.messages.length,
      contentHash, requestedBy: input.requestedBy, approvedBy: input.approval.approvedBy,
      approvalSource: input.approval.source,
    });
    return { ...shape(inserted.rows[0]), duplicate: false };
  }
  const existing = await pool.query<OutboxRow>(
    'SELECT * FROM veridis_runtime_v1.whatsapp_outbox WHERE idempotency_key=$1', [input.idempotencyKey],
  );
  const row = existing.rows[0];
  if (!row) throw new Error('No se pudo encolar el envío de WhatsApp');
  if (row.content_hash !== contentHash) {
    throw new Error('La llave de idempotencia ya se usó con otro destinatario o texto; usa una llave nueva');
  }
  return { ...shape(row), duplicate: true };
}

export async function getWhatsAppOutboxRecord(pool: Pool, id: string): Promise<WhatsAppOutboxRecord | null> {
  const result = await pool.query<OutboxRow>(
    'SELECT * FROM veridis_runtime_v1.whatsapp_outbox WHERE id=$1', [z.uuid().parse(id)],
  );
  return result.rows[0] ? shape(result.rows[0]) : null;
}

// Despacha a lo sumo un envío aprobado. sendOne es el socket real del puente (whatsapp.ts);
// aquí solo vive la gobernanza: reclamo atómico, hash, grants, auditoría y estado final.
export async function processWhatsAppOutboxOnce(
  pool: Pool,
  sendOne: (jid: string, text: string) => Promise<string | null>,
  options: { delayMs?: number; now?: Date } = {},
): Promise<{ outcome: 'idle' | 'sent' | 'failed' | 'expired'; record?: WhatsAppOutboxRecord }> {
  const now = options.now ?? new Date();
  await pool.query(
    `UPDATE veridis_runtime_v1.whatsapp_outbox
     SET status='expired', updated_at=clock_timestamp()
     WHERE status='approved' AND expires_at <= $1`,
    [now.toISOString()],
  );
  const claim = await pool.query<OutboxRow>(
    `UPDATE veridis_runtime_v1.whatsapp_outbox
     SET status='sending', attempts=attempts+1, updated_at=clock_timestamp()
     WHERE id = (
       SELECT id FROM veridis_runtime_v1.whatsapp_outbox
       WHERE status='approved' AND expires_at > $1 AND (send_after IS NULL OR send_after <= $1)
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING *`,
    [now.toISOString()],
  );
  const row = claim.rows[0];
  if (!row) return { outcome: 'idle' };

  const scope = AccessScope.parse(row.scope);
  const messages = z.array(z.string().min(1)).min(1).parse(row.messages);
  const providerMessageIds: string[] = [];
  try {
    if (whatsappContentHash(row.recipient_jid, messages) !== row.content_hash) {
      throw new Error('El contenido ya no empata con el hash aprobado; no se envía');
    }
    await assertGrants(pool, scope, Principal.parse(row.approved_by), new Date());
    for (const [index, text] of messages.entries()) {
      if (index > 0 && (options.delayMs ?? 700) > 0) {
        await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 700));
      }
      const messageId = await sendOne(row.recipient_jid, text);
      if (messageId) providerMessageIds.push(messageId);
    }
    const done = await pool.query<OutboxRow>(
      `UPDATE veridis_runtime_v1.whatsapp_outbox
       SET status='sent', provider_message_ids=$2, sent_at=clock_timestamp(), updated_at=clock_timestamp()
       WHERE id=$1 RETURNING *`,
      [row.id, JSON.stringify(providerMessageIds)],
    );
    await audit(pool, scope, 'whatsapp.send.sent', {
      outboxId: row.id, recipientLabel: row.recipient_label,
      recipientMasked: maskJid(row.recipient_jid), providerMessageIds,
    });
    return { outcome: 'sent', record: shape(done.rows[0]!) };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    const failed = await pool.query<OutboxRow>(
      `UPDATE veridis_runtime_v1.whatsapp_outbox
       SET status='failed', provider_message_ids=$2, last_error=$3, updated_at=clock_timestamp()
       WHERE id=$1 RETURNING *`,
      [row.id, JSON.stringify(providerMessageIds), message],
    );
    await audit(pool, scope, 'whatsapp.send.failed', {
      outboxId: row.id, recipientLabel: row.recipient_label,
      recipientMasked: maskJid(row.recipient_jid), providerMessageIds, error: message,
    });
    return { outcome: 'failed', record: shape(failed.rows[0]!) };
  }
}
