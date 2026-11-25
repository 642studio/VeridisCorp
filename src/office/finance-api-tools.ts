import { createHmac } from 'node:crypto';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { clip } from './repo-tools.js';

// Facturación real (CFDI) de 642CORE: a diferencia de finance-tools.ts (Postgres directo,
// finance_invoices), las facturas timbradas NO viven ahí — esa tabla está vacía en el Supabase
// compartido. Core las emite y guarda contra un microservicio aparte, "Veridis Finance"
// (VERIDIS_FINANCE_URL), autenticado con un JWT HS256 de un minuto firmado con
// CORE_FINANCE_SECRET — mismo esquema que financeToken() en 642CORE
// (src/modules/finance-adapter/server.ts). Confirmado en vivo el 2026-11-12: la llamada real a
// GET /api/finance/invoices devuelve {"data": [...]} con las facturas timbradas reales de toda
// la agencia (no requiere ni admite filtrar por cliente desde este endpoint). Solo lectura: este
// archivo nunca llama cfdi/issue, cfdi/cancel ni ninguna ruta de escritura.

interface LiveInvoice {
  uuid_sat?: string;
  direction?: string;
  emitter?: string;
  receiver?: string;
  total?: string;
  status?: string;
  invoice_date?: string;
  paid_at?: string | null;
  cfdi_document_id?: string;
}

export function isFinanceApiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const { VERIDIS_FINANCE_URL, CORE_FINANCE_SECRET, VERIDIS_FINANCE_ORGANIZATION_ID } = env;
  return Boolean(VERIDIS_FINANCE_URL && CORE_FINANCE_SECRET && CORE_FINANCE_SECRET.length >= 32 && VERIDIS_FINANCE_ORGANIZATION_ID);
}

// Sub/user_id sintético: esta llamada la origina el agente, no un humano autenticado en Core.
// El servicio solo lo usa para atribución en sus propios logs (probado en vivo, sin validar
// contra una tabla de usuarios); nunca se usa para decidir alcance — eso lo da organization_id.
function financeApiToken(organizationId: string, secret: string): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const content = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    iss: '642-core', aud: 'veridis-finance', sub: 'veridiscorp-agent', user_id: 'veridiscorp-agent',
    organization_id: organizationId, role: 'viewer', iat: now, exp: now + 60,
  })}`;
  return `${content}.${createHmac('sha256', secret).update(content).digest('base64url')}`;
}

function financeApiConfig(): { url: string; secret: string; organizationId: string } {
  const url = process.env.VERIDIS_FINANCE_URL;
  const secret = process.env.CORE_FINANCE_SECRET;
  const organizationId = process.env.VERIDIS_FINANCE_ORGANIZATION_ID;
  if (!url || !secret || !organizationId) throw new Error('Veridis Finance no configurado (VERIDIS_FINANCE_URL/CORE_FINANCE_SECRET/VERIDIS_FINANCE_ORGANIZATION_ID)');
  return { url, secret, organizationId };
}

async function callFinanceApi(path: string, query: Record<string, string> = {}): Promise<unknown> {
  const { url, secret, organizationId } = financeApiConfig();
  const qs = new URLSearchParams(query);
  const response = await fetch(`${url.replace(/\/$/, '')}/api/finance/${path}?${qs}`, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { authorization: `Bearer ${financeApiToken(organizationId, secret)}`, 'content-type': 'application/json' },
  });
  const result = await response.json() as { error?: string; data?: unknown };
  if (!response.ok) throw new Error(`Veridis Finance (${response.status}): ${result?.error ?? 'operación rechazada'}`);
  return result.data;
}

// A diferencia de callFinanceApi, esta respuesta es binaria (el PDF real del CFDI, no JSON) —
// mismo esquema de JWT, mismo prefijo /api/finance/.
async function callFinanceApiBinary(path: string): Promise<{ buffer: Buffer; contentType: string }> {
  const { url, secret, organizationId } = financeApiConfig();
  const response = await fetch(`${url.replace(/\/$/, '')}/api/finance/${path}`, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { authorization: `Bearer ${financeApiToken(organizationId, secret)}` },
  });
  if (!response.ok) {
    let message = `Veridis Finance (${response.status})`;
    try { const body = await response.json() as { error?: string }; if (body?.error) message += `: ${body.error}`; } catch { /* cuerpo no era JSON */ }
    throw new Error(message);
  }
  const contentType = response.headers.get('content-type') ?? 'application/pdf';
  return { buffer: Buffer.from(await response.arrayBuffer()), contentType };
}

const Limit = z.number().int().min(1).max(50).default(15);
const InvoiceStatus = z.enum(['pending', 'paid', 'cancelled']);

export const financeListInvoicesLiveTool = tool(
  async ({ limit, status }) => {
    const data = await callFinanceApi('invoices', { limit: String(limit) });
    const invoices = (Array.isArray(data) ? data as LiveInvoice[] : [])
      .filter((inv) => !status || inv.status === status);
    return clip(invoices.length
      ? JSON.stringify({ facturas: invoices.map((inv) => ({
          uuid: inv.uuid_sat, direccion: inv.direction, emisor: inv.emitter, receptor: inv.receiver,
          total: inv.total, estado: inv.status, fecha: inv.invoice_date, pagada: inv.paid_at,
          cfdiDocumentId: inv.cfdi_document_id,
        })) })
      : 'Sin facturas CFDI registradas.');
  },
  {
    name: 'finance_list_invoices_live',
    description: 'Lista las facturas CFDI reales emitidas/recibidas en el módulo de Facturación de 642CORE (servicio Veridis Finance), de toda la agencia — no requiere ni admite cliente. Úsala para facturas reales/timbradas; finance_list_invoices (otra herramienta) consulta una tabla distinta que hoy está vacía. Devuelve "cfdiDocumentId" por factura, necesario para finance_download_invoice_pdf. Solo lectura.',
    schema: z.object({ limit: Limit, status: InvoiceStatus.optional() }),
  },
);

export const FINANCE_API_TOOLS = [financeListInvoicesLiveTool];

// Entregable con efecto secundario real (guarda el PDF en office_files, mismo patrón que
// pdf.generate/video.render en intelligence.ts) — a propósito en un permiso aparte
// (finance.download_pdf), no en finance.read: así review() conserva finance.read (puede volver a
// listar/consultar) pero nunca puede guardar archivos por su cuenta. Nunca descarga XML, nunca
// cancela ni emite — eso son otras rutas de Veridis Finance, fuera de esta herramienta.
export const financeDownloadInvoicePdfTool = tool(
  async ({ cfdiDocumentId }) => {
    const { buffer, contentType } = await callFinanceApiBinary(`cfdi/${cfdiDocumentId}/pdf`);
    return JSON.stringify({ filename: `factura-${cfdiDocumentId}.pdf`, contentType, base64: buffer.toString('base64') });
  },
  {
    name: 'finance_download_invoice_pdf',
    description: 'Descarga el PDF real de una factura CFDI ya identificada con finance_list_invoices_live (usa su "cfdiDocumentId" exacto). Guarda el archivo real; nunca inventes el resultado.',
    schema: z.object({ cfdiDocumentId: z.string().uuid().describe('cfdiDocumentId exacto devuelto por finance_list_invoices_live') }),
  },
);

export const FINANCE_PDF_TOOLS = [financeDownloadInvoicePdfTool];

export async function describeFinanceApi(): Promise<string | null> {
  if (!isFinanceApiConfigured()) return null;
  return 'Facturación real de 642CORE disponible (Veridis Finance, solo lectura, toda la agencia): usa '
    + 'finance_list_invoices_live para las facturas CFDI timbradas recientes (no es la misma fuente que '
    + 'finance_list_invoices). Si además tienes permitido descargar el PDF, finance_download_invoice_pdf '
    + 'baja el archivo real de una factura ya identificada, usando su cfdiDocumentId.';
}
