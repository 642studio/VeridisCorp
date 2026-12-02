# Servidor MCP de VeridisCorp

Fecha: 2 de diciembre de 2026. Estado: **andamio verificado en vivo, solo lectura (fase 1)**.
El servidor MCP **no** queda corriendo como servicio todavia y **no** esta publicado.

## Que es

VeridisCorp era solo *cliente* MCP (`src/office/mcp-client.ts`, `src/runtime/mcp-store.ts`;
unica conexion registrada: `kali-audit`). Este servidor lo convierte tambien en *servidor*
MCP: expone las herramientas reales de Corp/Core por MCP Streamable HTTP, para que un
cliente MCP (Muse) administre la empresa a traves de Corp, en vez de con herramientas
sueltas. Reutiliza las funciones `tool` ya existentes; no reescribe logica de negocio.

## Archivos

- `src/mcp-server/server.ts` — servidor (McpServer + StreamableHTTPServerTransport),
  auth Bearer, cableado de memoria y pool de lectura de Core, registro de herramientas.
- `src/mcp-server/cli.ts` — entrada: `npm run mcp:serve`.
- `scripts/mcp-smoke-test.ts` — cliente MCP real (SDK) que lista herramientas y llama
  a las 6 de lectura; usado para verificar el servidor.
- `package.json` — script `mcp:serve`.
- `.env` (solo en el VPS, nunca en git) — `MCP_SERVER_TOKEN` (hex de 64 caracteres,
  generado el 2 dic 2026) y `MCP_SERVER_PORT=7780`.

## Como se levanta

```bash
cd /home/seis/VeridisCorp
npm run mcp:serve
# veridiscorp-mcp-server v0.1.0 escuchando en http://127.0.0.1:7780/mcp (solo lectura, 6 herramientas)
```

Escucha **solo en 127.0.0.1, puerto 7780** (libre y sin choques: el runtime HTTP usa
el 7777). Sin `MCP_SERVER_TOKEN` en `.env` no arranca. `GET /health` responde
`{"ok":true,"service":"veridiscorp-mcp-server","version":"0.1.0"}` sin auth.

## Auth

Cada peticion a `/mcp` exige `Authorization: Bearer <MCP_SERVER_TOKEN>`.
Sin token o con token incorrecto responde **401**. El token vive solo en el `.env` del
VPS; para usarlo desde otra maquina hay que copiarlo por un canal seguro, nunca por
chat ni por git. Rotarlo es cambiar el valor en `.env` y reiniciar el servidor.

## Herramientas expuestas (fase 1, solo lectura)

| Herramienta | Origen | Que hace |
| --- | --- | --- |
| `crm_inspect_workspace` | `core-api-tools.ts` | Expediente de un cliente en Core (contactos, solicitudes, actividad) |
| `projects_list_tasks` | `core-api-tools.ts` | Lista tareas internas de Core |
| `projects_get_task` | `core-api-tools.ts` | Una tarea de Core por ID |
| `finance_get_client_summary` | `finance-tools.ts` | Cuentas, facturas por estado y ultimas transacciones (solo lectura) |
| `finance_list_invoices` | `finance-tools.ts` | Facturas de un cliente (solo lectura) |
| `memory_query` | `tools.ts` | Busca en la memoria corporativa por significado |

Cada llamada a Core lleva `agentId: 'pm'` y un `orderId` UUID nuevo por llamada
(igual que `src/office/intelligence.ts:291`). Todo va por la API de Core
(`POST /api/integrations/veridiscorp/actions`); el rol SQL de Corp **no** tiene
permiso sobre las tablas `tasks` ni `social_*` de Core, asi que nunca se lee ni se
escribe a esas tablas por SQL directo.

## Como probarlo

Con el servidor levantado, en otra terminal:

```bash
cd /home/seis/VeridisCorp
set -a; source .env; set +a
npx tsx scripts/mcp-smoke-test.ts
```

Verificado el 2 dic 2026 (cliente 642 Studio, `67921b8d-4d77-4b38-b947-f8bdd1c279ed`):
`listTools` devuelve exactamente las 6 herramientas; `crm_inspect_workspace`
devuelve el cliente activo con su actividad de auditoria del piloto; `projects_list_tasks`
devuelve las 2 tareas piloto en `done`; `projects_get_task` devuelve la tarea
`4f35c452…`; `finance_get_client_summary` devuelve Santander 0.00 MXN, 0 facturas y
las ultimas 10 transacciones; `finance_list_invoices` responde "Sin facturas para
\"642 Studio\""; `memory_query` devuelve 3 memorias confirmadas sobre 642 Studio.
Sin token, `/mcp` responde 401.

## Que falta para la fase 2 (escrituras)

Las escrituras **no** estan registradas: el codigo esta preparado y comentado en
`src/mcp-server/server.ts` (seccion FASE 2). Antes de exponerlas falta:

1. **Aprobacion humana de Corp.** Hoy la aprobacion vive en el flujo de oficina
   (`src/governance/approvals.ts` + ApprovalPanel web). Un cliente MCP externo no pasa
   por ese flujo; exponer escrituras solo con el Bearer permitiria crear/corregir
   tareas o publicar sin revision humana. Hay que cablear la aprobacion (herramienta
   de aprobacion previa + expediente de oficina) antes de registrarlas.
2. **Mapear herramienta -> agente.** Hoy todo va como `'pm'`; en Core,
   `update_contact` y `update_request` solo los permiten `cm` y `pm`, y las tareas
   solo `pm`. El servidor debe asignar el agente correcto por herramienta.
3. **Publicar en redes** (`publish_facebook_post`, `publish_instagram_post`) exige
   ademas la aprobacion explicita de Adrian caso por caso (regla vigente de la Fase 0):
   publican de verdad y no tienen freno dentro de la herramienta.
4. Registrar entonces: `projects_create_task`, `projects_update_task`,
   `crm_update_contact`, `crm_update_request` y, aparte, las de publicacion.

## Que falta para publicarlo (tunel Cloudflare)

Hoy el servidor solo escucha en localhost y no hay servicio systemd: hay que
levantarlo a mano. Para que Muse lo use desde fuera del VPS:

1. Crear un servicio systemd (p. ej. `mcpserver642.service`) que corra
   `npm run mcp:serve` con el `.env` del repo y reinicio automatico.
2. Anadir un ingress en la config del tunel existente
   (`cloudflared-veridiscorp.service`, `/etc/cloudflared/`): un hostname
   (p. ej. `mcp.642studio.com` o un subdominio bajo el dominio de VeridisCorp)
   apuntando a `http://127.0.0.1:7780`.
3. Protegerlo con **Cloudflare Access** (el runtime de VeridisCorp ya usa ese
   modelo): solo la identidad de Muse/Adrian llega al endpoint; el Bearer
   `MCP_SERVER_TOKEN` queda como segunda capa, nunca como unica defensa.
4. Verificar desde fuera: `curl` con y sin token, y una llamada `listTools` con
   el cliente MCP apuntando al hostname publico.
5. Rotar el token si alguna vez se expuso fuera del `.env` del VPS.
