import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { migrate, provisionSession } from '../src/runtime/database.js';
import {
  enqueueApprovedWhatsAppSend, processWhatsAppOutboxOnce, validateApprovedSend,
  whatsappContentHash, type WhatsAppApprovedSendInput,
} from '../src/runtime/whatsapp-outbox.js';
import type { AccessScope, Principal } from '../src/governance/contracts.js';

const scope: AccessScope = {
  workspaceId: 'veridiscorp', companyId: '642-studio', divisionId: 'general',
  clientId: null, projectId: null,
};
const adrian: Principal = { kind: 'human', id: 'adrian' };

function input(overrides: Partial<WhatsAppApprovedSendInput> = {}): WhatsAppApprovedSendInput {
  return {
    recipientJid: '5210000000001@s.whatsapp.net',
    recipientLabel: 'Adrian (prueba)',
    messages: ['Hola Adrian', 'Prueba de envío gobernado'],
    requestedBy: { kind: 'service', id: 'muse' },
    approval: {
      approvedBy: adrian, approvedAt: new Date().toISOString(), source: 'muse-chat',
    },
    idempotencyKey: `prueba-${randomUUID()}`,
    ...overrides,
  };
}

test('una aprobación de más de 24 h no autoriza el envío', () => {
  const old = input({
    approval: {
      approvedBy: adrian,
      approvedAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString(),
      source: 'muse-chat',
    },
  });
  assert.throws(() => validateApprovedSend(old, new Date()), /venció/);
});

test('el hash ata destinatario y texto exacto', () => {
  const a = whatsappContentHash('5210000000001@s.whatsapp.net', ['Hola']);
  const b = whatsappContentHash('5210000000001@s.whatsapp.net', ['Hola!']);
  const c = whatsappContentHash('5210000000002@s.whatsapp.net', ['Hola']);
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

const connectionString = process.env.VERIDIS_TEST_DATABASE_URL;

test('bandeja gobernada sobre PostgreSQL real', { skip: !connectionString, timeout: 30000 }, async () => {
  const pool = new Pool({ connectionString, max: 4 });
  await migrate(pool);
  const testScope: AccessScope = { ...scope, workspaceId: randomUUID() };
  const human: Principal = { kind: 'human', id: randomUUID() };
  await provisionSession(pool, {
    principal: human, scope: testScope,
    expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    permissions: [
      {
        principal: human, operations: ['approval.decide', 'external.communicate'],
        resourceType: 'workflow', resourceIds: ['office-pilot'],
      },
      {
        principal: { kind: 'service', id: 'whatsapp-bridge' },
        operations: ['draft.create', 'data.read', 'external.communicate'],
        resourceType: 'workflow', resourceIds: ['office-pilot'],
      },
    ],
  });
  try {
    const sendInput = input({
      approval: { approvedBy: human, approvedAt: new Date().toISOString(), source: 'test' },
    });
    const queued = await enqueueApprovedWhatsAppSend(pool, testScope, sendInput);
    assert.equal(queued.status, 'approved');
    assert.equal(queued.duplicate, false);

    // Misma llave y mismo contenido: no duplica.
    const again = await enqueueApprovedWhatsAppSend(pool, testScope, sendInput);
    assert.equal(again.id, queued.id);
    assert.equal(again.duplicate, true);

    // Misma llave con otro texto: se rechaza.
    await assert.rejects(
      enqueueApprovedWhatsAppSend(pool, testScope, { ...sendInput, messages: ['Otro texto'] }),
      /idempotencia/,
    );

    const sentTexts: string[] = [];
    const result = await processWhatsAppOutboxOnce(pool, async (_jid, text) => {
      sentTexts.push(text);
      return `msg-${sentTexts.length}`;
    }, { delayMs: 0 });
    assert.equal(result.outcome, 'sent');
    assert.deepEqual(sentTexts, sendInput.messages);
    assert.deepEqual(result.record?.providerMessageIds, ['msg-1', 'msg-2']);

    // Ya despachado: la bandeja queda vacía, no se reenvía.
    const idle = await processWhatsAppOutboxOnce(pool, async () => 'msg-x', { delayMs: 0 });
    assert.equal(idle.outcome, 'idle');
  } finally {
    await pool.end();
  }
});
