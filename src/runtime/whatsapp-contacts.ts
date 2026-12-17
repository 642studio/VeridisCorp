import type { Pool } from 'pg';
import { z } from 'zod';
import { AccessScope } from '../governance/contracts.js';
import { scopeKey } from './database.js';
import { maskJid } from './whatsapp-outbox.js';

// Directorio de contactos de WhatsApp de 642Studio: quién es cada JID, de qué tipo es
// (equipo, freelancer, cliente), su rol y los temas por los que se le escribe. Es la pieza
// que permite decir «mándale a Clara lo de RIVI» sin números en el chat: Muse resuelve
// persona/tema aquí y el envío sale por la bandeja gobernada (whatsapp-outbox.ts), siempre
// con aprobación humana del texto exacto. El JID completo vive solo en esta tabla; todo lo
// que sale por CLI o logs va enmascarado. El puente alimenta el directorio solo: captura el
// nombre de perfil (pushName) de quien escribe y refresca los miembros del grupo de equipo
// al conectar, sin pisar nunca el nombre/tipo/temas ya confirmados por un humano.

export const WhatsAppContactKind = z.enum(['self', 'team', 'freelancer', 'client', 'unknown']);
export type WhatsAppContactKind = z.infer<typeof WhatsAppContactKind>;

const JID_PATTERN = /^[0-9]{5,20}@(s\.whatsapp\.net|lid|g\.us)$/;
const Topic = z.string().trim().toLowerCase().min(2).max(40);

export const WhatsAppContactProfileInput = z.object({
  jid: z.string().trim().regex(JID_PATTERN, 'JID de WhatsApp inválido'),
  label: z.string().trim().min(1).max(120),
  kind: WhatsAppContactKind,
  role: z.string().trim().min(1).max(160).optional(),
  topics: z.array(Topic).max(20).default([]),
  inboundAllowed: z.boolean().default(false),
  outboundEnabled: z.boolean().default(true),
  inTeamGroup: z.boolean().default(false),
  notes: z.string().trim().min(1).max(500).optional(),
}).strict();
export type WhatsAppContactProfileInput = z.infer<typeof WhatsAppContactProfileInput>;

export interface WhatsAppContact {
  label: string;
  kind: WhatsAppContactKind;
  role: string | null;
  topics: string[];
  jidMasked: string;
  pushName: string | null;
  inboundAllowed: boolean;
  outboundEnabled: boolean;
  inTeamGroup: boolean;
  isGroupAdmin: boolean;
  lastSeenAt: string | null;
}

type ContactRow = {
  jid: string; label: string | null; kind: WhatsAppContactKind; role: string | null;
  topics: unknown; push_name: string | null; inbound_allowed: boolean;
  outbound_enabled: boolean; in_team_group: boolean; is_group_admin: boolean;
  last_seen_at: Date | null;
};

function shape(row: ContactRow): WhatsAppContact {
  return {
    label: row.label ?? row.push_name ?? maskJid(row.jid),
    kind: row.kind,
    role: row.role,
    topics: Array.isArray(row.topics) ? row.topics as string[] : [],
    jidMasked: maskJid(row.jid),
    pushName: row.push_name,
    inboundAllowed: row.inbound_allowed,
    outboundEnabled: row.outbound_enabled,
    inTeamGroup: row.in_team_group,
    isGroupAdmin: row.is_group_admin,
    lastSeenAt: row.last_seen_at?.toISOString() ?? null,
  };
}

// Alta o actualización del perfil confirmado por un humano (siembra inicial y ajustes).
// No toca push_name ni last_seen_at: eso lo mantiene el puente con lo que ve en vivo.
export async function upsertWhatsAppContactProfile(
  pool: Pool, scopeInput: AccessScope, rawInput: unknown,
): Promise<WhatsAppContact> {
  const scope = AccessScope.parse(scopeInput);
  const input = WhatsAppContactProfileInput.parse(rawInput);
  const result = await pool.query<ContactRow>(
    `INSERT INTO veridis_runtime_v1.whatsapp_contacts
       (scope_key, scope, jid, label, kind, role, topics, inbound_allowed, outbound_enabled,
        in_team_group, notes, confirmed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,clock_timestamp())
     ON CONFLICT (scope_key, jid) DO UPDATE SET
       label=EXCLUDED.label, kind=EXCLUDED.kind, role=EXCLUDED.role, topics=EXCLUDED.topics,
       inbound_allowed=EXCLUDED.inbound_allowed, outbound_enabled=EXCLUDED.outbound_enabled,
       in_team_group=EXCLUDED.in_team_group, notes=EXCLUDED.notes,
       confirmed_at=clock_timestamp(), updated_at=clock_timestamp()
     RETURNING *`,
    [
      scopeKey(scope), scope, input.jid, input.label, input.kind, input.role ?? null,
      JSON.stringify(input.topics), input.inboundAllowed, input.outboundEnabled,
      input.inTeamGroup, input.notes ?? null,
    ],
  );
  return shape(result.rows[0]!);
}

// Lo que el puente ve en vivo: alguien escribió (DM o grupo) o apareció en el grupo de
// equipo. Crea la fila como 'unknown' si no existía y actualiza pushName/última vez; nunca
// pisa label/kind/temas confirmados.
export async function observeWhatsAppContact(
  pool: Pool, scope: AccessScope,
  observed: { jid: string; pushName?: string | null; inTeamGroup?: boolean; isGroupAdmin?: boolean },
): Promise<void> {
  if (!JID_PATTERN.test(observed.jid)) return;
  await pool.query(
    `INSERT INTO veridis_runtime_v1.whatsapp_contacts
       (scope_key, scope, jid, kind, push_name, in_team_group, is_group_admin, last_seen_at)
     VALUES ($1,$2,$3,'unknown',$4,$5,$6,clock_timestamp())
     ON CONFLICT (scope_key, jid) DO UPDATE SET
       push_name=COALESCE(EXCLUDED.push_name, veridis_runtime_v1.whatsapp_contacts.push_name),
       in_team_group=veridis_runtime_v1.whatsapp_contacts.in_team_group OR EXCLUDED.in_team_group,
       is_group_admin=EXCLUDED.is_group_admin,
       last_seen_at=clock_timestamp(), updated_at=clock_timestamp()`,
    [
      scopeKey(scope), scope, observed.jid, observed.pushName?.trim() || null,
      observed.inTeamGroup ?? false, observed.isGroupAdmin ?? false,
    ],
  ).catch(() => undefined);
}

// WHATSAPP_ALLOWED_JIDS sigue siendo la fuente de verdad de quién puede hablar con Corp por
// DM; el directorio solo refleja ese estado para poder consultarlo.
export async function syncWhatsAppInboundAllowed(
  pool: Pool, scope: AccessScope, allowedJids: Set<string>,
): Promise<void> {
  await pool.query(
    `UPDATE veridis_runtime_v1.whatsapp_contacts
     SET inbound_allowed = (jid = ANY($2::text[])), updated_at=clock_timestamp()
     WHERE scope_key=$1`,
    [scopeKey(scope), [...allowedJids]],
  ).catch(() => undefined);
}

export async function listWhatsAppContacts(
  pool: Pool, scope: AccessScope, topic?: string,
): Promise<WhatsAppContact[]> {
  const result = await pool.query<ContactRow>(
    `SELECT * FROM veridis_runtime_v1.whatsapp_contacts
     WHERE scope_key=$1
     ORDER BY CASE kind WHEN 'self' THEN 0 WHEN 'team' THEN 1 WHEN 'freelancer' THEN 2
       WHEN 'client' THEN 3 ELSE 4 END, label NULLS LAST, jid`,
    [scopeKey(scope)],
  );
  const contacts = result.rows.map(shape);
  if (!topic) return contacts;
  const wanted = normalizeTopic(topic);
  return contacts.filter((c) => c.topics.some((t) => normalizeTopic(t) === wanted));
}

export function normalizeTopic(topic: string): string {
  return topic.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Resuelve un destinatario por nombre exacto (sin acentos ni mayúsculas) para el envío
// gobernado. Falla si no existe, si hay duplicados o si tiene el envío deshabilitado:
// nunca adivina un número.
export async function resolveWhatsAppRecipient(
  pool: Pool, scope: AccessScope, label: string,
): Promise<{ jid: string; label: string }> {
  const result = await pool.query<ContactRow>(
    'SELECT * FROM veridis_runtime_v1.whatsapp_contacts WHERE scope_key=$1 AND label IS NOT NULL',
    [scopeKey(scope)],
  );
  const wanted = normalizeTopic(label);
  const matches = result.rows.filter((r) => normalizeTopic(r.label ?? '') === wanted);
  if (matches.length === 0) throw new Error(`No hay contacto de WhatsApp llamado «${label}» en el directorio`);
  if (matches.length > 1) throw new Error(`Hay ${matches.length} contactos llamados «${label}»; desambigua en el directorio`);
  const row = matches[0]!;
  if (!row.outbound_enabled) throw new Error(`El envío a «${row.label}» está deshabilitado en el directorio`);
  return { jid: row.jid, label: row.label! };
}

// --- Grupos ---
// Los grupos del número del estudio también se identifican y organizan por tema: el grupo
// interno de equipo, los de boletines para medios de comunicación (642News) y cualquier otro
// donde participe el estudio. El puente refresca la lista al conectar
// (groupFetchAllParticipating); el nombre real del grupo (subject) viene de WhatsApp y la
// clasificación/temas los confirma un humano. Enviar a un grupo pasa por la misma bandeja
// gobernada con aprobación del texto exacto, igual que a una persona.

export const WhatsAppGroupKind = z.enum(['team', 'bulletin', 'media', 'client', 'community', 'unknown']);
export type WhatsAppGroupKind = z.infer<typeof WhatsAppGroupKind>;

export interface WhatsAppGroup {
  label: string;
  subject: string | null;
  kind: WhatsAppGroupKind;
  topics: string[];
  jidMasked: string;
  participantCount: number;
  announceOnly: boolean;
  outboundEnabled: boolean;
  lastSeenAt: string | null;
}

type GroupRow = {
  jid: string; subject: string | null; label: string | null; kind: WhatsAppGroupKind;
  topics: unknown; participant_count: number; announce_only: boolean;
  outbound_enabled: boolean; last_seen_at: Date | null;
};

function shapeGroup(row: GroupRow): WhatsAppGroup {
  return {
    label: row.label ?? row.subject ?? maskJid(row.jid),
    subject: row.subject,
    kind: row.kind,
    topics: Array.isArray(row.topics) ? row.topics as string[] : [],
    jidMasked: maskJid(row.jid),
    participantCount: row.participant_count,
    announceOnly: row.announce_only,
    outboundEnabled: row.outbound_enabled,
    lastSeenAt: row.last_seen_at?.toISOString() ?? null,
  };
}

// Clasificación inicial por el nombre del grupo, solo como propuesta: un humano la confirma
// o corrige con whatsapp-group-set y esa confirmación ya no se pisa en refrescos siguientes.
export function suggestGroupKind(subject: string | null): WhatsAppGroupKind {
  const name = normalizeTopic(subject ?? '');
  if (/(boletin|prensa|medios|comunicacion|noticias|yegaz|zuaque)/.test(name)) return 'bulletin';
  // "Cliente x 642 Studio" es el grupo de trabajo con ese cliente, no el interno.
  if (/ x 642/.test(name) || /642 studio marketing/.test(name)) return 'client';
  if (/(equipo|642team|642 studio|conta 642|interno)/.test(name)) return 'team';
  return 'unknown';
}

export async function observeWhatsAppGroup(
  pool: Pool, scope: AccessScope,
  observed: {
    jid: string; subject?: string | null; description?: string | null;
    participantCount?: number; announceOnly?: boolean;
  },
): Promise<void> {
  if (!/^[0-9-]{5,30}@g\.us$/.test(observed.jid)) return;
  await pool.query(
    `INSERT INTO veridis_runtime_v1.whatsapp_groups
       (scope_key, scope, jid, subject, description, kind, participant_count, announce_only, last_seen_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())
     ON CONFLICT (scope_key, jid) DO UPDATE SET
       subject=COALESCE(EXCLUDED.subject, veridis_runtime_v1.whatsapp_groups.subject),
       description=COALESCE(EXCLUDED.description, veridis_runtime_v1.whatsapp_groups.description),
       kind=CASE WHEN veridis_runtime_v1.whatsapp_groups.confirmed_at IS NULL
         THEN EXCLUDED.kind ELSE veridis_runtime_v1.whatsapp_groups.kind END,
       participant_count=EXCLUDED.participant_count,
       announce_only=EXCLUDED.announce_only,
       last_seen_at=clock_timestamp(), updated_at=clock_timestamp()`,
    [
      scopeKey(scope), scope, observed.jid, observed.subject?.trim() || null,
      observed.description?.trim() || null, suggestGroupKind(observed.subject ?? null),
      observed.participantCount ?? 0, observed.announceOnly ?? false,
    ],
  ).catch(() => undefined);
}

export const WhatsAppGroupProfileInput = z.object({
  jid: z.string().trim().regex(/^[0-9-]{5,30}@g\.us$/, 'JID de grupo inválido'),
  label: z.string().trim().min(1).max(160).optional(),
  kind: WhatsAppGroupKind,
  topics: z.array(Topic).max(20).default([]),
  outboundEnabled: z.boolean().default(true),
  notes: z.string().trim().min(1).max(500).optional(),
}).strict();
export type WhatsAppGroupProfileInput = z.infer<typeof WhatsAppGroupProfileInput>;

export async function upsertWhatsAppGroupProfile(
  pool: Pool, scopeInput: AccessScope, rawInput: unknown,
): Promise<WhatsAppGroup> {
  const scope = AccessScope.parse(scopeInput);
  const input = WhatsAppGroupProfileInput.parse(rawInput);
  const result = await pool.query<GroupRow>(
    `INSERT INTO veridis_runtime_v1.whatsapp_groups
       (scope_key, scope, jid, label, kind, topics, outbound_enabled, notes, confirmed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())
     ON CONFLICT (scope_key, jid) DO UPDATE SET
       label=COALESCE(EXCLUDED.label, veridis_runtime_v1.whatsapp_groups.label),
       kind=EXCLUDED.kind, topics=EXCLUDED.topics,
       outbound_enabled=EXCLUDED.outbound_enabled, notes=EXCLUDED.notes,
       confirmed_at=clock_timestamp(), updated_at=clock_timestamp()
     RETURNING *`,
    [
      scopeKey(scope), scope, input.jid, input.label ?? null, input.kind,
      JSON.stringify(input.topics), input.outboundEnabled, input.notes ?? null,
    ],
  );
  return shapeGroup(result.rows[0]!);
}

export async function listWhatsAppGroups(
  pool: Pool, scope: AccessScope, topic?: string,
): Promise<WhatsAppGroup[]> {
  const result = await pool.query<GroupRow>(
    `SELECT * FROM veridis_runtime_v1.whatsapp_groups
     WHERE scope_key=$1
     ORDER BY CASE kind WHEN 'team' THEN 0 WHEN 'bulletin' THEN 1 WHEN 'media' THEN 2
       WHEN 'client' THEN 3 WHEN 'community' THEN 4 ELSE 5 END,
       subject NULLS LAST, jid`,
    [scopeKey(scope)],
  );
  const groups = result.rows.map(shapeGroup);
  if (!topic) return groups;
  const wanted = normalizeTopic(topic);
  return groups.filter((g) =>
    g.kind === wanted || g.topics.some((t) => normalizeTopic(t) === wanted));
}

export async function resolveWhatsAppGroup(
  pool: Pool, scope: AccessScope, label: string,
): Promise<{ jid: string; label: string }> {
  const result = await pool.query<GroupRow>(
    'SELECT * FROM veridis_runtime_v1.whatsapp_groups WHERE scope_key=$1',
    [scopeKey(scope)],
  );
  const wanted = normalizeTopic(label);
  const matches = result.rows.filter((r) =>
    normalizeTopic(r.label ?? '') === wanted || normalizeTopic(r.subject ?? '') === wanted);
  if (matches.length === 0) throw new Error(`No hay grupo de WhatsApp llamado «${label}» en el directorio`);
  if (matches.length > 1) throw new Error(`Hay ${matches.length} grupos llamados «${label}»; desambigua en el directorio`);
  const row = matches[0]!;
  if (!row.outbound_enabled) throw new Error(`El envío al grupo «${row.label ?? row.subject}» está deshabilitado en el directorio`);
  return { jid: row.jid, label: row.label ?? row.subject ?? maskJid(row.jid) };
}

// --- Miembros de grupo ---
// Quien esta en cada grupo, para identificar a los contactos de cliente de los grupos
// "Cliente x 642 Studio" sin meter cientos de desconocidos al directorio de personas:
// la membresia vive aparte y solo se promueve a contacto confirmado quien se identifica.
export async function observeWhatsAppGroupMember(
  pool: Pool, scope: AccessScope,
  member: { groupJid: string; contactJid: string; isAdmin?: boolean },
): Promise<void> {
  if (!/^[0-9-]{5,30}@g\.us$/.test(member.groupJid) || !JID_PATTERN.test(member.contactJid)) return;
  await pool.query(
    `INSERT INTO veridis_runtime_v1.whatsapp_group_members
       (scope_key, scope, group_jid, contact_jid, is_admin, last_seen_at)
     VALUES ($1,$2,$3,$4,$5,clock_timestamp())
     ON CONFLICT (scope_key, group_jid, contact_jid) DO UPDATE SET
       is_admin=EXCLUDED.is_admin, last_seen_at=clock_timestamp()`,
    [scopeKey(scope), scope, member.groupJid, member.contactJid, member.isAdmin ?? false],
  ).catch(() => undefined);
}

export interface WhatsAppGroupMember {
  group: string;
  groupKind: WhatsAppGroupKind;
  label: string | null;
  kind: WhatsAppContactKind | null;
  jidMasked: string;
  isAdmin: boolean;
}

export async function listWhatsAppGroupMembers(
  pool: Pool, scope: AccessScope, groupKind?: string,
): Promise<WhatsAppGroupMember[]> {
  const result = await pool.query<{
    subject: string | null; group_kind: WhatsAppGroupKind; label: string | null;
    kind: WhatsAppContactKind | null; contact_jid: string; is_admin: boolean;
  }>(
    `SELECT g.subject, g.kind AS group_kind, c.label, c.kind, m.contact_jid, m.is_admin
     FROM veridis_runtime_v1.whatsapp_group_members m
     JOIN veridis_runtime_v1.whatsapp_groups g
       ON g.scope_key=m.scope_key AND g.jid=m.group_jid
     LEFT JOIN veridis_runtime_v1.whatsapp_contacts c
       ON c.scope_key=m.scope_key AND c.jid=m.contact_jid
     WHERE m.scope_key=$1 AND ($2::text IS NULL OR g.kind=$2)
     ORDER BY g.subject, c.label NULLS LAST, m.contact_jid`,
    [scopeKey(scope), groupKind ?? null],
  );
  return result.rows.map((r) => ({
    group: r.subject ?? 'sin nombre',
    groupKind: r.group_kind,
    label: r.label,
    kind: r.kind,
    jidMasked: maskJid(r.contact_jid),
    isAdmin: r.is_admin,
  }));
}
