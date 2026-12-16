import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { callApi, formatResult, VeridisApiError, type VeridisApiConfig } from './api-client.js';

const UUID = /^[0-9a-f-]{36}$/;
const AGENT_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/;

function ok(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: formatResult(value) }] };
}
function fail(error: unknown): CallToolResult {
  const message = error instanceof VeridisApiError || error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text', text: message }], isError: true };
}

// Catálogo de solo lectura — Fase 1 de docs/mcp-server-design.md. Cada herramienta llama la misma
// ruta que ya usa el panel web (src/runtime/http.ts), con la sesión que aprovisionó
// `npm run runtime:provision`; ninguna escribe, y todas quedan anotadas readOnlyHint para que el
// cliente MCP las ofrezca sin pedir confirmación de un paso con efecto real.
export function registerReadOnlyTools(server: McpServer, config: VeridisApiConfig): void {
  server.registerTool('office_ask', {
    title: 'Preguntar al asistente de la oficina',
    description: 'Respuesta rápida con la memoria corporativa ya consultada (POST /office/assistant/ask, data.read). ' +
      'Si lo pedido es trabajo real, devuelve mode:"order" con el objetivo redactado en vez de ejecutarlo — crear ' +
      'ese expediente es otra herramienta, todavía no incluida en esta fase.',
    inputSchema: {
      question: z.string().trim().min(1).max(4000),
      threadId: z.string().regex(UUID, 'Debe ser un UUID de conversación').optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ question, threadId }) => {
    try { return ok(await callApi(config, 'POST', '/office/assistant/ask', { question, ...(threadId ? { threadId } : {}) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_orders', {
    title: 'Listar expedientes de la oficina',
    description: 'Expedientes de oficina del ámbito autorizado de la sesión (GET /office/orders, data.read).',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try { return ok(await callApi(config, 'GET', '/office/orders')); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_order', {
    title: 'Ver un expediente de la oficina',
    description: 'Expediente completo: tareas, eventos, llamadas de modelo, preguntas y respuestas ya intercambiadas ' +
      '(GET /office/orders/{id}, data.read).',
    inputSchema: { orderId: z.string().regex(UUID, 'Debe ser un UUID de expediente') },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ orderId }) => {
    try { return ok(await callApi(config, 'GET', `/office/orders/${orderId}`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_schedules', {
    title: 'Listar tareas programadas',
    description: 'Tareas programadas del ámbito autorizado, con su próxima ejecución (GET /office/schedules, data.read).',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try { return ok(await callApi(config, 'GET', '/office/schedules')); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_schedule', {
    title: 'Ver una tarea programada',
    description: 'Una tarea programada por id (GET /office/schedules/{id}, data.read).',
    inputSchema: { scheduleId: z.string().regex(UUID, 'Debe ser un UUID de tarea programada') },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ scheduleId }) => {
    try { return ok(await callApi(config, 'GET', `/office/schedules/${scheduleId}`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_connections', {
    title: 'Listar conexiones MCP salientes',
    description: 'Conexiones MCP del ámbito (ClickUp, n8n, etc.) con su estado y herramientas activas ' +
      '(GET /office/connections, data.read). No confundir con este mismo servidor MCP, que es entrante.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try { return ok(await callApi(config, 'GET', '/office/connections')); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_memory', {
    title: 'Consultar memoria corporativa',
    description: 'Memorias corporativas por estado (GET /office/memory, data.read). Por defecto "proposed" ' +
      '(vigente sin confirmar); también admite "validated", "superseded" o "quarantined".',
    inputSchema: { status: z.enum(['proposed', 'validated', 'superseded', 'quarantined']).optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ status }) => {
    try { return ok(await callApi(config, 'GET', `/office/memory${status ? `?status=${status}` : ''}`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_organization', {
    title: 'Ver el organigrama',
    description: 'Organigrama y catálogo de perfiles (GET /organization, data.read), sin instrucciones ni contexto de cada puesto.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try { return ok(await callApi(config, 'GET', '/organization')); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_agent', {
    title: 'Ver el perfil completo de un agente',
    description: 'Instrucciones, contexto, capacidades y herramientas permitidas de un agente (GET /agents/{id}, data.read).',
    inputSchema: { agentId: z.string().regex(AGENT_ID, 'Id de agente inválido') },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ agentId }) => {
    try { return ok(await callApi(config, 'GET', `/agents/${agentId}`)); }
    catch (error) { return fail(error); }
  });
}

// Fecha fija: necesita el nombre, el objetivo y el cron exactos — distinto del cron en texto
// llano que vería un humano, pero es lo mismo que guardaría la llamada real, y ésa es la garantía
// que importa en una vista previa.
const SCHEDULE_WARNING = 'Esto queda corriendo sin supervisión cada vez que dispare, nadie lo ' +
  'revisa en el momento — confirma con el humano antes de llamar otra vez con confirm:true.';
function preview(action: string, details: Record<string, unknown>): CallToolResult {
  return ok({ preview: true, action, ...details, warning: SCHEDULE_WARNING });
}

// Catálogo con efecto real — Fase 2 de docs/mcp-server-design.md. Decisión explícita (2026-11-19,
// tras feedback directo): mientras hay un humano chateando, él mismo es la aprobación — crear o
// avanzar un expediente, disparar una tarea una vez, o abrir una conexión MCP no llevan ningún
// paso propio, solo las anotaciones para que el cliente MCP las trate como lo que son. Las tres
// que instalan o cambian algo que va a correr SIN que nadie lo mire cuando dispare
// (create_schedule, update_schedule, delete_schedule) sí llevan un `confirm: boolean`: sin
// confirm:true, describen exactamente qué harían y no llaman al API.
export function registerEffectTools(server: McpServer, config: VeridisApiConfig): void {
  server.registerTool('create_order', {
    title: 'Crear un expediente real',
    description: 'Crea un expediente real y lo hace avanzar hasta que el CEO lo cierre, lo pause o pregunte algo ' +
      '(POST /office/orders, draft.create) — puede encadenar varias llamadas reales a modelos, no solo una. ' +
      'Recomendado: usar primero office_ask para redactar el objetivo y mostrárselo al humano antes de llamar esto.',
    inputSchema: { objective: z.string().trim().min(1).max(4000) },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ objective }) => {
    try { return ok(await callApi(config, 'POST', '/office/orders', { objective })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('advance_order', {
    title: 'Avanzar un expediente activo',
    description: 'Continúa un expediente "active" sin pregunta pendiente (POST /office/orders/{id}/advance, ' +
      'draft.create) — llamadas reales a modelos.',
    inputSchema: { orderId: z.string().regex(UUID, 'Debe ser un UUID de expediente') },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ orderId }) => {
    try { return ok(await callApi(config, 'POST', `/office/orders/${orderId}/advance`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('answer_order', {
    title: 'Responder la pregunta de un expediente',
    description: 'Responde la pregunta pendiente (ask_user) de un expediente y continúa (POST /office/orders/{id}/answer, ' +
      'draft.create) — llamadas reales a modelos.',
    inputSchema: {
      orderId: z.string().regex(UUID, 'Debe ser un UUID de expediente'),
      answer: z.string().trim().min(1).max(16000),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ orderId, answer }) => {
    try { return ok(await callApi(config, 'POST', `/office/orders/${orderId}/answer`, { answer })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_schedule', {
    title: 'Programar una tarea recurrente',
    description: 'Instala una tarea con cron real que disparará expedientes sola, sin supervisión (POST /office/schedules, ' +
      'data.write). Sin confirm:true describe lo que instalaría, sin instalarlo; con confirm:true lo instala.',
    inputSchema: {
      name: z.string().trim().min(1).max(200),
      objective: z.string().trim().min(1).max(4000),
      cronExpression: z.string().trim().min(1).max(100),
      timezone: z.string().trim().min(1).max(100),
      confirm: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ name, objective, cronExpression, timezone, confirm }) => {
    if (!confirm) return preview('create_schedule', { name, objective, cronExpression, timezone });
    try { return ok(await callApi(config, 'POST', '/office/schedules', { name, objective, cronExpression, timezone })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_schedule', {
    title: 'Editar una tarea programada',
    description: 'Cambia nombre, objetivo, cron, zona horaria o si está activa, de una tarea que ya corre sola ' +
      '(POST /office/schedules/{id}/update, data.write). Sin confirm:true describe los cambios sin aplicarlos; ' +
      'con confirm:true los aplica. Pasa solo los campos que cambian.',
    inputSchema: {
      scheduleId: z.string().regex(UUID, 'Debe ser un UUID de tarea programada'),
      name: z.string().trim().min(1).max(200).optional(),
      objective: z.string().trim().min(1).max(4000).optional(),
      cronExpression: z.string().trim().min(1).max(100).optional(),
      timezone: z.string().trim().min(1).max(100).optional(),
      enabled: z.boolean().optional(),
      confirm: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ scheduleId, confirm, ...fields }) => {
    if (!confirm) return preview('update_schedule', { scheduleId, changes: fields });
    try { return ok(await callApi(config, 'POST', `/office/schedules/${scheduleId}/update`, fields)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('delete_schedule', {
    title: 'Borrar una tarea programada',
    description: 'Borra una tarea programada; no afecta expedientes que ya haya creado (POST /office/schedules/{id}/delete, ' +
      'data.write). Sin confirm:true muestra qué se borraría (nombre, objetivo, cron) sin borrarlo; con confirm:true borra.',
    inputSchema: {
      scheduleId: z.string().regex(UUID, 'Debe ser un UUID de tarea programada'),
      confirm: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ scheduleId, confirm }) => {
    if (!confirm) {
      try { return preview('delete_schedule', { scheduleId, current: await callApi(config, 'GET', `/office/schedules/${scheduleId}`) }); }
      catch (error) { return fail(error); }
    }
    try { return ok(await callApi(config, 'POST', `/office/schedules/${scheduleId}/delete`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('fire_schedule', {
    title: 'Disparar una tarea programada ahora',
    description: 'Disparo manual de una tarea programada, igual que la dispararía su cron (POST /office/schedules/{id}/fire, ' +
      'draft.create) — respeta el mismo candado contra solapamiento y límite de tasa que el disparo automático.',
    inputSchema: { scheduleId: z.string().regex(UUID, 'Debe ser un UUID de tarea programada') },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ scheduleId }) => {
    try { return ok(await callApi(config, 'POST', `/office/schedules/${scheduleId}/fire`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('connect_mcp_server', {
    title: 'Conectar un servidor MCP saliente',
    description: 'Conecta un servidor MCP remoto (o lo deja solicitado sin url) para que los agentes con mcp.use lo usen ' +
      '(POST /office/connections, data.write). Solo sus herramientas de lectura nacen activas; un humano activa las demás ' +
      'desde el panel. La credencial, si se da, viaja cifrada y nunca se devuelve en la respuesta.',
    inputSchema: {
      name: z.string().trim().min(1).max(40),
      url: z.string().trim().max(500).nullable().optional(),
      purpose: z.string().trim().min(1).max(500),
      credential: z.object({
        headerName: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9-]+$/).optional(),
        value: z.string().trim().min(1).max(4000),
      }).nullable().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ name, url, purpose, credential }) => {
    try { return ok(await callApi(config, 'POST', '/office/connections', { name, url: url ?? null, purpose, credential: credential ?? null })); }
    catch (error) { return fail(error); }
  });
}
