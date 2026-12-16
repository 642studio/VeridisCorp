// Servidor MCP de VeridisCorp (fase 1: SOLO LECTURA).
//
// Expone las herramientas reales de Corp/Core por MCP Streamable HTTP para que un cliente
// MCP (Muse) administre la empresa a traves de Corp, en vez de con herramientas sueltas.
// Reutiliza las funciones tool ya existentes; no reescribe logica de negocio.
//
// Seguridad:
// - Escucha solo en 127.0.0.1 (nunca 0.0.0.0). Publicarlo exige el tunel Cloudflare
//   existente (cloudflared-veridiscorp.service) + Cloudflare Access (ver docs/mcp-server.md).
// - Exige `Authorization: Bearer <MCP_SERVER_TOKEN>` en cada peticion a /mcp.
// - Solo lectura en esta fase: las escrituras estan preparadas pero COMENTADAS abajo;
//   exponerlas exige antes la aprobacion humana de Corp (fase 2).
//
// Arranque: `npm run mcp:serve` (o `npx tsx src/mcp-server/cli.ts`).
import 'dotenv/config';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Pool } from 'pg';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  crmInspectWorkspaceTool,
  projectsListTasksTool,
  projectsGetTaskTool,
} from '../office/core-api-tools.js';
import { financeGetClientSummaryTool, financeListInvoicesTool } from '../office/finance-tools.js';
import { memoryQueryTool, configureMemory } from '../office/tools.js';
import { configureCoreDb } from '../office/core-tools.js';
import { MemoryStore, companyMemoryScope } from '../runtime/memory-store.js';
import { createEmbedder, embeddingProfileFromEnv } from '../runtime/embeddings.js';

export const MCP_SERVER_NAME = 'veridiscorp-mcp-server';
export const MCP_SERVER_VERSION = '0.1.0';

const HOST = process.env.MCP_SERVER_HOST ?? '127.0.0.1';
const PORT = Number.parseInt(process.env.MCP_SERVER_PORT ?? '7780', 10);
const TOKEN = process.env.MCP_SERVER_TOKEN?.trim() ?? '';

// Igual que src/runtime/cli.ts: la memoria y el pool de lectura de Core se configuran una
// vez al arrancar, nunca por llamada. Sin DATABASE_URL no hay memoria: fallo claro al arrancar.
function configureAccess(): void {
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL (memoria corporativa)');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 5000 });
  const embeddingProfile = embeddingProfileFromEnv();
  const memoryStore = new MemoryStore(pool, createEmbedder(embeddingProfile), embeddingProfile.model);
  configureMemory(memoryStore, companyMemoryScope());
  if (process.env.CORE_DATABASE_URL) {
    configureCoreDb(new Pool({
      connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000,
    }));
  }
}

// Core exige agente y expediente identificados en cada llamada (ver
// src/office/intelligence.ts:291). Un orderId UUID nuevo por llamada: la idempotencia de
// operationKey es por expediente, asi que cada llamada MCP es su propio expediente.
function coreConfig() {
  return { metadata: { veridisAgentId: 'pm', veridisOrderId: randomUUID() } } as never;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

async function runTool(invoke: () => Promise<unknown>): Promise<ToolResult> {
  try {
    const out = await invoke();
    return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] };
  } catch (error) {
    return {
      content: [{ type: 'text', text: `Error: ${error instanceof Error ? error.message : String(error)}` }],
      isError: true,
    };
  }
}

const UUID = z.string().uuid().describe('UUID exacto obtenido al consultar Core');
const TASK_STATUS = z.enum(['pending', 'in_progress', 'review', 'approved', 'done', 'blocked']);

function buildServer(): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION });

  server.registerTool('crm_inspect_workspace', {
    description: 'Consulta contactos, solicitudes e historial reciente de un cliente en Core. Devuelve IDs y updated_at para cambios posteriores. Solo lectura.',
    inputSchema: { clientId: UUID },
  }, async ({ clientId }) => runTool(() =>
    crmInspectWorkspaceTool.invoke({ clientId } as never, coreConfig())));

  server.registerTool('projects_list_tasks', {
    description: 'Lista una pagina de tareas del modulo interno de Core, con cliente, ID, estado y updated_at. Sin ClickUp. Omitir clientId consulta la agencia.',
    inputSchema: {
      clientId: UUID.optional(),
      status: TASK_STATUS.optional(),
      limit: z.number().int().min(1).max(20).optional(),
      afterId: UUID.optional(),
    },
  }, async (args) => runTool(() =>
    projectsListTasksTool.invoke({ ...args } as never, coreConfig())));

  server.registerTool('projects_get_task', {
    description: 'Consulta una tarea interna de Core por cliente e ID, con descripcion, fechas, subtarea padre, responsables y version. Solo lectura.',
    inputSchema: { clientId: UUID, taskId: UUID },
  }, async ({ clientId, taskId }) => runTool(() =>
    projectsGetTaskTool.invoke({ clientId, taskId } as never, coreConfig())));

  server.registerTool('finance_get_client_summary', {
    description: 'Resumen financiero de un cliente de Core: cuentas activas con su saldo, facturas agrupadas por estado y ultimas transacciones. Solo lectura; no incluye polizas contables ni ajustes fiscales.',
    inputSchema: { client: z.string().trim().min(1).max(80).describe('id (uuid) o slug del cliente') },
  }, async ({ client }) => runTool(() =>
    financeGetClientSummaryTool.invoke({ client } as never, coreConfig())));

  server.registerTool('finance_list_invoices', {
    description: 'Lista facturas (CFDI) de un cliente de Core, opcionalmente filtradas por estado (pending/paid/cancelled). Solo lectura.',
    inputSchema: {
      client: z.string().trim().min(1).max(80).describe('id (uuid) o slug del cliente'),
      status: z.enum(['pending', 'paid', 'cancelled']).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    },
  }, async (args) => runTool(() =>
    financeListInvoicesTool.invoke({ ...args } as never, coreConfig())));

  server.registerTool('memory_query', {
    description: 'Busca en la memoria corporativa (por significado) y devuelve las memorias mas relevantes. Cada resultado dice si un humano ya lo confirmo ("confirmed": true) o sigue sin confirmar.',
    inputSchema: {
      question: z.string().trim().min(1).max(500).describe('La pregunta o tema a buscar en la memoria corporativa'),
      limit: z.number().int().min(1).max(20).optional(),
    },
  }, async ({ question, limit }) => runTool(() =>
    memoryQueryTool.invoke({ question, limit } as never)));

  // ---------------------------------------------------------------------------
  // FASE 2 — ESCRITURAS (NO exponer todavia; codigo preparado, registro comentado)
  // ---------------------------------------------------------------------------
  // Antes de registrar cualquiera de estas herramientas falta:
  //  1. Aprobacion humana de Corp: hoy la aprobacion vive en el flujo de oficina
  //     (src/governance/approvals.ts + ApprovalPanel en la web). Un cliente MCP externo
  //     no pasa por ese flujo; exponer escrituras solo con el Bearer del servidor MCP
  //     permitiria publicar, corregir clientes o crear tareas sin que ningun humano
  //     lo revise. Hay que cablear la aprobacion (p. ej. herramienta de aprobacion
  //     previa + expediente de oficina) antes de registrarlas.
  //  2. Decidir el agente por herramienta: hoy todo va como 'pm'; update_contact y
  //     update_request solo los permiten 'cm' y 'pm' en Core (actions.ts), y
  //     create/update task solo 'pm'. El servidor debe mapear herramienta -> agente.
  //  3. Publicar por redes exige ademas la aprobacion explicita de Adrian caso por
  //     caso (regla vigente desde la Fase 0): publish_facebook_post y
  //     publish_instagram_post publican de verdad y no tienen freno dentro de la
  //     herramienta.
  //
  //  import {
  //    crmUpdateContactTool, crmUpdateRequestTool,
  //    projectsCreateTaskTool, projectsUpdateTaskTool,
  //  } from '../office/core-api-tools.js';
  //  server.registerTool('projects_create_task', {...}, async (args) =>
  //    runTool(() => projectsCreateTaskTool.invoke({ ...args } as never, coreConfig())));
  //  server.registerTool('projects_update_task', {...}, async (args) =>
  //    runTool(() => projectsUpdateTaskTool.invoke({ ...args } as never, coreConfig())));
  //  server.registerTool('crm_update_contact', {...}, ...);
  //  server.registerTool('crm_update_request', {...}, ...);
  //  // Publicacion en redes (tools.ts: publish_facebook_post / publish_instagram_post):
  //  // NO registrar hasta tener aprobacion humana por publicacion.
  // ---------------------------------------------------------------------------

  return server;
}

function authorized(req: IncomingMessage): boolean {
  if (!TOKEN) return false;
  const header = req.headers.authorization ?? '';
  const actual = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${TOKEN}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : undefined;
}

export async function startMcpServer(): Promise<void> {
  if (!TOKEN) throw new Error('Falta MCP_SERVER_TOKEN en .env');
  if (!Number.isFinite(PORT) || PORT <= 0) throw new Error('MCP_SERVER_PORT invalido');
  configureAccess();
  const server = buildServer();
  const transports: Record<string, StreamableHTTPServerTransport> = {};

  const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: MCP_SERVER_NAME, version: MCP_SERVER_VERSION }));
      return;
    }
    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'No encontrado' }));
      return;
    }
    if (!authorized(req)) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'No autorizado' }));
      return;
    }
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    try {
      if (req.method === 'POST') {
        let transport = sessionId ? transports[sessionId] : undefined;
        if (!transport) {
          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => { transports[id] = transport as StreamableHTTPServerTransport; },
          });
          transport.onclose = () => {
            const id = transport?.sessionId;
            if (id) delete transports[id];
          };
          await server.connect(transport);
        }
        await transport.handleRequest(req, res, await readJsonBody(req));
        return;
      }
      if (req.method === 'GET' || req.method === 'DELETE') {
        const transport = sessionId ? transports[sessionId] : undefined;
        if (!transport) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Sesion MCP no encontrada' }));
          return;
        }
        await transport.handleRequest(req, res);
        return;
      }
      res.writeHead(405, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Metodo no permitido' }));
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Error interno' }));
      }
    }
  });

  await new Promise<void>((resolve) => httpServer.listen(PORT, HOST, resolve));
  console.log(`${MCP_SERVER_NAME} v${MCP_SERVER_VERSION} escuchando en http://${HOST}:${PORT}/mcp (solo lectura, 6 herramientas)`);
}
