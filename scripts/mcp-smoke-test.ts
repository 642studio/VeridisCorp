// Prueba del servidor MCP de VeridisCorp como cliente MCP real (SDK).
// Uso: con el servidor levantado (`npm run mcp:serve`), en otra terminal:
//   set -a; source .env; set +a; npx tsx scripts/mcp-smoke-test.ts
// Lee MCP_SERVER_TOKEN del entorno; nunca lleva el token escrito.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const CLIENT_642_STUDIO = '67921b8d-4d77-4b38-b947-f8bdd1c279ed';
const url = process.env.MCP_SERVER_URL ?? 'http://127.0.0.1:7780/mcp';
const token = process.env.MCP_SERVER_TOKEN?.trim();
if (!token) throw new Error('Falta MCP_SERVER_TOKEN en el entorno');

const client = new Client({ name: 'mcp-smoke-test', version: '0.1.0' }, { capabilities: {} });
const transport = new StreamableHTTPClientTransport(new URL(url), {
  requestInit: { headers: { Authorization: `Bearer ${token}` } },
});
await client.connect(transport);

const tools = await client.listTools();
console.log('TOOLS:', tools.tools.map((t) => t.name).join(', '));

async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text?: string }[])
    .filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
  console.log(`--- ${name} isError=${Boolean(result.isError)} ---\n${text.slice(0, 3000)}\n`);
}

await call('crm_inspect_workspace', { clientId: CLIENT_642_STUDIO });
await call('projects_list_tasks', { clientId: CLIENT_642_STUDIO, limit: 5 });
await call('projects_get_task', { clientId: CLIENT_642_STUDIO, taskId: '4f35c452-083c-4025-ac1c-5b992fff528d' });
await call('finance_get_client_summary', { client: '642-studio' });
await call('finance_list_invoices', { client: '642-studio', limit: 5 });
await call('memory_query', { question: 'Que es 642 Studio y que hace VeridisCorp', limit: 3 });

await client.close();
console.log('SMOKE DONE');
