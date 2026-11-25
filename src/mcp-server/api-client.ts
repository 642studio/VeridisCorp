// Cliente HTTP mínimo hacia el API ya gobernada de VeridisCorp (ver docs/runtime-pilot.md).
// No decide permisos: reenvía la sesión tal cual la validó `npm run runtime:provision`. El
// servidor MCP (server.ts) es solo traducción de protocolo sobre estas mismas rutas — ver
// docs/mcp-server-design.md para el diseño completo y qué queda fuera de esta fase.
import { redactSecrets } from '../office/repo-tools.js';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class VeridisApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface VeridisApiConfig { readonly baseUrl: string; readonly token: string; }

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): VeridisApiConfig {
  const token = (env.VERIDIS_MCP_SESSION_TOKEN ?? '').trim();
  if (!TOKEN_PATTERN.test(token)) {
    throw new Error(
      'VERIDIS_MCP_SESSION_TOKEN falta o no tiene el formato de una sesión real (43 caracteres). ' +
      'Aprovisiona una con "npm run runtime:provision" (ver docs/mcp-server-design.md) y pásala por ' +
      'variable de entorno, nunca como argumento de una herramienta.',
    );
  }
  const baseUrl = (env.VERIDIS_MCP_API_BASE_URL ?? 'http://127.0.0.1:3000').trim().replace(/\/+$/, '');
  return { baseUrl, token };
}

function isErrorBody(value: unknown): value is { error: string } {
  return typeof value === 'object' && value !== null && 'error' in value
    && typeof (value as { error: unknown }).error === 'string';
}

export async function callApi(config: VeridisApiConfig, method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${config.token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    throw new VeridisApiError(`No se pudo contactar ${config.baseUrl}: ${error instanceof Error ? error.message : String(error)}`, 0);
  }
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try { parsed = JSON.parse(text); }
    catch { throw new VeridisApiError(`Respuesta no JSON del API (${response.status})`, response.status); }
  }
  if (!response.ok) throw new VeridisApiError(isErrorBody(parsed) ? parsed.error : `Error HTTP ${response.status}`, response.status);
  return parsed;
}

const MAX_TOOL_OUTPUT = 8000;
// Mismo criterio que repo-tools.ts: tapar credenciales antes de que el resultado llegue al
// cliente MCP (Claude Desktop, ChatGPT), aunque la sesión ya tenga permisos acotados.
export function formatResult(value: unknown): string {
  const safe = redactSecrets(JSON.stringify(value, null, 2));
  return safe.length > MAX_TOOL_OUTPUT
    ? `${safe.slice(0, MAX_TOOL_OUTPUT)}\n… [recortado: ${safe.length - MAX_TOOL_OUTPUT} caracteres más]`
    : safe;
}
