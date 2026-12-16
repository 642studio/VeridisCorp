import 'dotenv/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadApiConfig } from './api-client.js';
import { registerReadOnlyTools, registerEffectTools } from './tools.js';

// Entrada del servidor MCP entrante de VeridisCorp (ver docs/mcp-server-design.md). Transporte
// stdio para Claude Desktop/Claude Code en el Mac, hablando con el API ya gobernada de la oficina
// (VERIDIS_MCP_API_BASE_URL) por Tailscale o loopback. No reemplaza src/office/mcp-client.ts (eso
// es lo saliente: un agente conectándose a servidores externos).
//
// Las ocho herramientas con efecto real (Fase 2) solo se registran con
// VERIDIS_MCP_ENABLE_WRITE_TOOLS=true — así agregar este servidor a un .mcp.json nuevo no las
// habilita por accidente antes de decidirlo explícitamente; la sesión además necesita sus propios
// grants (draft.create y data.write sobre workflow/office-pilot), que la de solo lectura no tiene.
async function main(): Promise<void> {
  const config = loadApiConfig();
  const writeToolsEnabled = (process.env.VERIDIS_MCP_ENABLE_WRITE_TOOLS ?? '').trim() === 'true';
  const server = new McpServer({ name: 'veridiscorp-office', version: '0.1.0' }, {
    instructions:
      'Herramientas sobre la oficina real de VeridisCorp (docs/mcp-server-design.md). office_ask ' +
      'responde preguntas con la memoria corporativa ya consultada y propone un "order" cuando lo ' +
      'pedido es trabajo real.' +
      (writeToolsEnabled
        ? ' create_order/advance_order/answer_order/fire_schedule/connect_mcp_server ejecutan ' +
          'directo mientras hay un humano en el chat. create_schedule/update_schedule/' +
          'delete_schedule instalan o cambian algo que corre sin supervisión futura: sin ' +
          'confirm:true describen lo que harían sin hacerlo; solo mandar confirm:true después de ' +
          'que un humano, no el modelo, dio el visto bueno explícito en el chat.'
        : ' Las herramientas con efecto real (crear expedientes, programar tareas, conectar ' +
          'servidores MCP) no están habilitadas en esta sesión.'),
  });
  registerReadOnlyTools(server, config);
  if (writeToolsEnabled) registerEffectTools(server, config);
  await server.connect(new StdioServerTransport());
  process.stderr.write(
    `Servidor MCP de VeridisCorp conectado por stdio (${writeToolsEnabled ? 'lectura + efecto real' : 'solo lectura'}). API: ${config.baseUrl}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`No se pudo iniciar el servidor MCP: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
