// Entrada del servidor MCP de VeridisCorp: `npm run mcp:serve`.
// Lee .env (dotenv/config en server.ts), exige MCP_SERVER_TOKEN y escucha en 127.0.0.1:7780.
import { startMcpServer } from './muse-admin-server.js';

startMcpServer().catch((error) => {
  console.error('No se pudo levantar el servidor MCP:', error instanceof Error ? error.message : error);
  process.exit(1);
});
