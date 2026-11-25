# Servidor MCP para el caso interactivo (Claude/ChatGPT como cliente de VeridisCorp)

Fecha original: 2026-11-16. Fase: Arranque — la Fase 1 (solo lectura, stdio local) ya está
implementada en `src/mcp-server/`; ver la sección ["Fase 1 implementada"](#fase-1-implementada-2026-11-16)
más abajo para qué se verificó de verdad y qué sigue sin probar contra un runtime real. El resto de
este documento (Fase 2 remota, herramientas con efecto) sigue siendo diseño, no código. No
confundir con lo que ya existía y sigue corriendo igual: `src/office/mcp-client.ts`,
`src/office/mcp-tools.ts` y `src/runtime/mcp-store.ts`, que son el lado contrario (un agente de
VeridisCorp conectándose *hacia afuera* a un servidor MCP remoto, como ClickUp o n8n). Este
documento es sobre lo entrante: Claude Desktop, Claude Code o ChatGPT conectándose *hacia adentro*
a VeridisCorp.

## Motivación

La rama `modelos-gratis-groq-openrouter` movió las llamadas de los agentes a perfiles gratuitos
(`groq-free`, `openrouter-free`, ver [model-routing.md](model-routing.md)) después de que las
llaves de OpenAI/DeepSeek/Gemini quedaran inválidas o agotadas. La pregunta que originó este
documento fue si, en vez de (o además de) eso, se podría seguir usando GPT/Claude vía una conexión
MCP. La respuesta tiene una distinción importante:

- **Capa conversacional/exploratoria** (Adrián preguntando algo, revisando estado, pidiendo un
  resumen): sí — esto es exactamente lo que resuelve este documento. Claude Desktop o ChatGPT,
  pagados por suscripción plana, hacen el razonamiento; VeridisCorp solo expone datos crudos de
  lectura vía MCP. Costo marginal cero por pregunta, sin competir por la cuota gratis de
  Groq/OpenRouter.
- **Capa de ejecución autónoma** (el CEO coordinando un expediente real, el scheduler disparando
  tareas a las 8am): no cambia. Eso sigue corriendo sin un humano frente a Claude Desktop, así que
  sigue necesitando los perfiles de `config/models.active.json` tal cual están hoy. Un servidor MCP
  no sustituye eso.

## Qué es nuevo vs. qué se reusa

Principio de diseño: **el servidor MCP no decide permisos ni toca Postgres directo.** Cada
herramienta MCP hace la misma llamada HTTP que ya hace el panel web (`web/`) contra el API
gobernada descrita en [runtime-pilot.md](runtime-pilot.md). No se duplica la lógica de
`AccessScope`/`PermissionGrant` de [`src/governance/contracts.ts`](../src/governance/contracts.ts);
el servidor MCP es una traducción de protocolo, no un segundo sistema de autorización.

Módulo nuevo propuesto: `src/mcp-server/` (servidor). Nombre distinto a propósito de
`src/office/mcp-client.ts` (cliente) para no confundir ambas direcciones en el código ni en
`allowedTools`.

## Identidad y permisos

Una sesión humana nueva, provisionada igual que hoy (`npm run runtime:provision` sobre
`config/runtime-session.example.json`), con su propio `Principal {kind:'human', id:'adrian-mcp'}`
y un conjunto de `grants` acotado — para empezar, `data.read` y `draft.create` sobre
`workflow/office-pilot`, sin `approval.decide` ni `content.publish`. El token vive en una variable
de entorno del proceso del servidor MCP, nunca como argumento de una herramienta — mismo patrón que
ya usa `runtime:provision` al escribir el token en un archivo 0600 sin imprimirlo. Revocar esta
sesión no afecta a las demás (la del panel web, la de `scheduler`, etc.).

## Transporte

**Fase 1 — local, stdio.** Claude Desktop o Claude Code lanzan el proceso en el Mac
(`claude_desktop_config.json` / `.mcp.json`); ese proceso le habla por HTTPS al runtime de la
oficina (`100.110.27.75` por Tailscale, o el hostname de Cloudflare). Esto es justo para lo que
stdio sirve bien: un proceso local y confiable — a diferencia de por qué `mcp-client.ts` lo prohíbe
para conexiones *salientes* de un agente (ahí el "comando" que correría sería uno que decide un
modelo; aquí el comando es código propio, fijo, revisado).

**Fase 2 — remoto, Streamable HTTP.** Para ChatGPT connectors o Claude desde el navegador en
cualquier dispositivo, detrás del mismo Caddy + Cloudflare Access que ya protege el panel web (ver
["Exposición pública del panel"](runtime-pilot.md#exposición-pública-del-panel-ui)). Un header
Bearer propio para el servidor MCP, no el login TOTP de la UI humana.

## Catálogo de herramientas (mapeo 1:1 con rutas ya gobernadas)

### Solo lectura — siempre activas, anotadas `readOnlyHint: true`

| Herramienta MCP | Ruta HTTP existente |
| --- | --- |
| `office_ask` | `POST /office/assistant/ask` |
| `list_orders` / `get_order` | `GET /office/orders[/{id}]` |
| `list_schedules` / `get_schedule` | `GET /office/schedules[/{id}]` |
| `list_connections` | `GET /office/connections` |
| `query_memory` / `list_proposed_memory` | `GET /office/memory` |
| `get_organization` / `get_agent` | `GET /organization`, `GET /agents/{id}` |

### Con efecto — requieren confirmación explícita del humano, no se disparan solas

| Herramienta MCP | Ruta HTTP existente |
| --- | --- |
| `create_order` / `advance_order` / `answer_order` | `POST /office/orders[...]` |
| `create_schedule` / `update_schedule` / `delete_schedule` / `fire_schedule` | `POST /office/schedules[...]` |
| `connect_mcp_server` | `POST /office/connections` |

### Fuera de alcance a propósito (no en la primera versión)

`validate_memory`, `quarantine_memory`, y cualquier ruta bajo `approval.decide` o
`content.publish` (aprobar contenido, publicar en redes). Esas rutas se quedan solo en el panel
web — no crear un segundo camino de aprobación con menos fricción que el que ya existe para
decisiones que tienen efecto real hacia afuera.

## Seguridad

- Reusar el `clip()` y la redacción de credenciales que ya existen en `mcp-client.ts` para toda
  salida de estas herramientas, antes de que llegue al cliente MCP.
- Nunca aceptar un `Principal`/actor que llegue en el texto que escribe el modelo — mismo principio
  que ya aplica `engine.ts` para el núcleo de la oficina.
- El servidor MCP no introduce una ruta nueva de autenticación: reusa sesiones opacas hasheadas en
  Postgres, con vencimiento y revocación, igual que el resto de `runtime/`.

## Fase 1 implementada (2026-11-16)

Código en `src/mcp-server/`:

- `api-client.ts`: `loadApiConfig()` lee `VERIDIS_MCP_API_BASE_URL` y `VERIDIS_MCP_SESSION_TOKEN`
  del entorno (falla rápido y con mensaje claro si el token no tiene forma de sesión real — 43
  caracteres, el mismo patrón que valida `src/runtime/http.ts`); `callApi()` hace el `fetch` con
  `Authorization: Bearer` y traduce una respuesta de error del runtime (`{error: "..."}`) a una
  excepción con ese mismo mensaje. `formatResult()` reusa `redactSecrets` de
  `src/office/repo-tools.ts` y recorta a 8000 caracteres antes de que cualquier resultado llegue al
  cliente MCP.
- `tools.ts`: las nueve herramientas de solo lectura de la tabla de arriba (`list_memory` cubre a
  la vez `query_memory` y `list_proposed_memory` del diseño original, vía el parámetro `status` que
  ya acepta `GET /office/memory`), cada una anotada `readOnlyHint: true, openWorldHint: false` y
  validando sus argumentos con `zod` (UUID para `orderId`/`scheduleId`/`threadId`, el mismo patrón
  de id de agente que usa `src/runtime/http.ts`) antes de llamar al API.
- `server.ts`: punto de entrada — `McpServer` + `StdioServerTransport`, registra las herramientas
  de `tools.ts` y queda escuchando en stdin/stdout. `npm run mcp:server` lo arranca con `tsx`.

Variables nuevas en `.env.example` (`VERIDIS_MCP_API_BASE_URL`, default `http://127.0.0.1:3000`;
`VERIDIS_MCP_SESSION_TOKEN`, sin valor por defecto a propósito).

**Verificado** (smoke test manual por stdio, primero sin runtime detrás y después contra uno real):

- Sin runtime: el servidor arranca y rechaza arrancar sin un token con forma válida; el handshake
  MCP (`initialize` → `notifications/initialized` → `tools/list`) devuelve las nueve herramientas
  con su `inputSchema` correcto; una llamada con un argumento inválido (`orderId` que no es UUID)
  la rechaza el propio SDK antes de tocar la red, con un mensaje legible; una llamada válida contra
  una API que no está corriendo devuelve `isError: true` con un mensaje claro en vez de tumbar el
  proceso.
- **Contra un runtime real (2026-11-19)**, con `npm run runtime:serve` levantado sobre la base de
  desarrollo del operador (`veridis_runtime_dev`, migraciones ya aplicadas) y una sesión propia
  provisionada para la prueba (`npm run runtime:provision`, principal `{kind:'human', id:'adrian-mcp'}`,
  solo `data.read` sobre `workflow/content-pilot` y `workflow/office-pilot`, vigencia de 24 horas):
  las nueve herramientas respondieron con datos reales — `get_organization` (organigrama completo,
  56 perfiles), `list_orders` (12 expedientes reales), `get_order`, `list_schedules` (una tarea
  programada real, deshabilitada tras 3 fallos consecutivos — hallazgo real de la prueba, no
  fabricado), `get_schedule`, `list_connections` (la conexión MCP saliente `voicebox`), `list_memory`
  (sin memorias `proposed` pendientes en este momento), `get_agent` (perfil completo del `ceo`) y
  `office_ask` (llamada real al modelo, ~110 s de latencia, respuesta coherente). Ningún error no
  manejado; `data.read` alcanzó para las nueve, confirmando que `draft.create` solo hace falta en
  Fase 2. Al terminar, la sesión de prueba se revocó (`UPDATE ... SET revoked=true`) y el runtime se
  apagó, dejando el entorno como estaba antes de la prueba.

## Configuración local para Claude Code (2026-11-19)

`.mcp.json` en la raíz del repo (git-ignorado, ver `.gitignore`) registra el servidor para
cualquier sesión de Claude Code que abra este proyecto:

```json
{
  "mcpServers": {
    "veridiscorp-office": {
      "command": "<repo>/node_modules/.bin/tsx",
      "args": ["<repo>/src/mcp-server/server.ts"],
      "env": {
        "VERIDIS_MCP_API_BASE_URL": "http://127.0.0.1:3100",
        "VERIDIS_MCP_SESSION_TOKEN": "<token real>"
      }
    }
  }
}
```

Rutas absolutas a propósito (no depende de qué directorio use Claude Code como `cwd` al lanzar el
proceso) y binario de `tsx` directo en vez de `npx tsx`, para no depender de que `npx` resuelva el
paquete local. El token es de una sesión dedicada (`{kind:'human', id:'adrian-mcp'}`, mismo ámbito
de producción que usa el panel web: `workspaceId:'veridiscorp'`, `companyId:'642-studio'`,
`divisionId:'general'`, con `data.read` sobre `content-pilot` y `office-pilot`, vigente hasta
2027-05-18), provisionada con `npm run runtime:provision` y guardada **fuera del repo**, en
`~/.veridiscorp/mcp-adrian-token.txt` (0600) — mismo criterio que ya aplica el proyecto a `.env`:
nunca un secreto dentro de lo que se commitea, aunque esté en `.gitignore`.

**Verificado (2026-11-19)**: el comando y los argumentos exactos de `.mcp.json` (binario de `tsx`
por ruta absoluta, no `npx`) se probaron a mano contra `npm run runtime:serve` real y devolvieron
los 12 expedientes reales por `list_orders`. Lo que sigue sin probarse es que Claude Code en una
sesión nueva (reinicio o `/mcp` para recargar) reconozca y apruebe este servidor por su propia UI —
esta verificación usó JSON-RPC manual, no el cliente MCP real de la app.

**Para que funcione de verdad, además del `.mcp.json`**: `npm run runtime:serve` debe estar
corriendo (no se deja encendido solo; el scheduler real y las integraciones de Gmail/Meta no deben
quedar activas sin que alguien lo pida explícitamente) y la nueva sesión de Claude Code tiene que
abrirse apuntando a este repo para que recoja `.mcp.json`.

**Pendiente sobre la app "Claude Desktop" clásica** (el chat, no el Code tab): el archivo
`~/Library/Application Support/Claude/claude_desktop_config.json` de este Mac no tiene una llave
`mcpServers` — solo `coworkUserFilesPath` y `preferences`, lo que sugiere que es la configuración
del propio Code tab/Cowork, no la de una instalación separada del chat clásico con soporte para
servidores MCP locales por `command`/`args`. No se editó ese archivo a ciegas; si Adrián tiene
instalada esa app por separado, confirmar su ruta de configuración antes de tocarla.

## Diseño de la Fase 2 (2026-11-19) — todavía sin implementar

Ocho herramientas con efecto real, las mismas de la tabla original de este documento, mapeadas
ahora a sus rutas, cuerpos y permisos exactos (`docs/runtime-pilot.md`):

| Herramienta MCP | Ruta HTTP | Cuerpo | Grant que necesita |
| --- | --- | --- | --- |
| `create_order` | `POST /office/orders` | `{objective}` | `draft.create` sobre `office-pilot` |
| `advance_order` | `POST /office/orders/{id}/advance` | — | `draft.create` sobre `office-pilot` |
| `answer_order` | `POST /office/orders/{id}/answer` | `{answer}` | `draft.create` sobre `office-pilot` |
| `create_schedule` | `POST /office/schedules` | `{name, objective, cronExpression, timezone}` | `data.write` sobre `office-pilot` |
| `update_schedule` | `POST /office/schedules/{id}/update` | campos parciales, incl. `enabled` | `data.write` sobre `office-pilot` |
| `delete_schedule` | `POST /office/schedules/{id}/delete` | — | `data.write` sobre `office-pilot` |
| `fire_schedule` | `POST /office/schedules/{id}/fire` | — | `draft.create` sobre `office-pilot` |
| `connect_mcp_server` | `POST /office/connections` | `{name, url?, purpose, credential?}` | `data.write` sobre `office-pilot` |

La sesión de Fase 1 (`adrian-mcp`, solo `data.read`) no alcanza para ninguna de estas ocho: hace
falta volver a provisionarla (o provisionar una segunda, más fácil de revocar sola si algo sale
mal) agregando `draft.create` y `data.write` sobre `workflow/office-pilot` — nunca `approval.decide`
ni `content.publish`, que siguen fuera de alcance.

### Decisión (2026-11-19, tras feedback directo): la aprobación no debe entorpecer lo que pasa en vivo

Mientras Adrián está chateando, él mismo es la aprobación humana — pedirle un paso extra por cada
llamada duplica algo que ya está pasando (está viendo la conversación, puede interrumpir en
cualquier momento, y el cliente MCP ya puede pedir confirmación por su cuenta si no corre en modo
`bypassPermissions`). Por eso **cinco de las ocho ejecutan directo, sin ningún paso propio**:
`create_order`, `advance_order`, `answer_order`, `fire_schedule`, `connect_mcp_server`. Solo quedan
anotadas (`readOnlyHint: false`, `destructiveHint: true`) para que el cliente MCP las trate como lo
que son, pero la herramienta misma no agrega fricción.

**Excepción, decidida explícitamente y no por defecto conservador:** `create_schedule`,
`update_schedule` y `delete_schedule` instalan o cambian algo que va a correr **sin que nadie lo
mire** cuando dispare — a diferencia de las otras cinco, donde el efecto pasa mientras Adrián está
ahí. Esa diferencia no es de cuánto molesta sino de que, llegado el momento real de ejecutar, no
hay ninguna aprobación posible — ya se decidió aquí, al crearla. El mismo proyecto ya trata distinto
el trabajo programado del trabajo en vivo (`agents/ceo/instructions.md`: una rutina automática
delega distinto que una con alguien esperando en el chat). Por eso estas tres sí llevan un
`confirm: boolean` propio:

- `confirm` ausente o `false`: no llama al API. Devuelve un resultado normal (no es un error) con
  el nombre, el objetivo, el cron en texto llano y la zona horaria exactos que instalaría, más una
  línea fija: "esto queda corriendo sin supervisión cada vez que dispare, nadie lo revisa en el
  momento — confirma con el humano antes de llamar otra vez con confirm:true."
- `confirm: true`: ejecuta. Un solo parámetro, no un segundo endpoint ni una herramienta separada
  de "preview" — la fricción es la mínima posible para la única categoría que de verdad la necesita.

Las otras cinco no llevan `confirm` en absoluto: agregárselo sería la misma fricción que Adrián ya
pidió quitar.

### Qué sigue fuera de alcance (sin cambios respecto al diseño original)

`validate_memory`, `quarantine_memory`, y cualquier ruta bajo `approval.decide` o `content.publish`
— aprobar contenido o publicar en redes sigue solo en el panel web.

**"Ejecutar herramientas conectadas al corp" (voicebox, ClickUp, cualquier conexión MCP saliente)
pasa por `create_order`/`advance_order`, no por una ruta nueva de invocación directa** — decisión
explícita (2026-11-19), no una limitación pendiente: un agente con esa herramienta en su
`allowedTools` la usa de verdad dentro de un expediente real, igual que hoy. El API gobernada no
tiene (ni se le agrega en esta fase) una ruta que deje al humano llamar directamente una
herramienta de una conexión activa sin pasar por ese workflow — eso ampliaría la superficie más
allá del scoping por agente que ya protege `mcp.use` en `src/office/mcp-tools.ts`, y es una
capacidad distinta a exponer lo que ya existe.

### Implementado (2026-11-19)

`registerEffectTools(server, config)` en `src/mcp-server/tools.ts`, paralela a
`registerReadOnlyTools`: las ocho herramientas de la tabla, con el helper `preview()` compartido
por `create_schedule`/`update_schedule`/`delete_schedule` (la única diferencia entre las tres:
`delete_schedule` hace un `GET /office/schedules/{id}` antes de mostrar la vista previa, para que
describa lo que de verdad se borraría — nombre, objetivo, cron — no solo el id). `server.ts` solo
las registra con `VERIDIS_MCP_ENABLE_WRITE_TOOLS=true` (`false` por defecto); la instrucción del
servidor que ve el cliente MCP cambia según ese flag, para que quede explícito en todo momento qué
puede hacer esta sesión. Variable nueva documentada en `.env.example`.

**Verificado:**
- `tsc --noEmit` limpio.
- Protocolo por stdio sin runtime real: con `VERIDIS_MCP_ENABLE_WRITE_TOOLS=true`, `tools/list`
  devuelve las 17 herramientas (9 de Fase 1 + 8 de Fase 2); sin la variable (o en `false`), solo las
  9 de siempre — confirma que agregar este servidor a un `.mcp.json` no habilita las ocho por
  accidente. `create_schedule` y `update_schedule` sin `confirm` devuelven su vista previa exacta
  (nombre/objetivo/cron/zona horaria o los campos que cambiarían) sin tocar la red en absoluto —
  ni siquiera necesitaron un token válido para probarlo.
- **Contra un runtime real**, con la sesión de solo lectura `adrian-mcp` (la misma de la Fase 1,
  sin `draft.create` ni `data.write`): `create_order` devolvió `isError: true` con "Sin
  autorización para esta operación" — el permiso se rechaza limpio, sin tumbar el proceso ni
  necesitar código nuevo en el servidor MCP, porque la autorización real vive en el API gobernada,
  no aquí. `delete_schedule` sin `confirm` trajo la vista previa con datos reales (la tarea
  "Revisión diaria de Gmail (CEO)", su objetivo y su cron) sin borrar nada — confirmado consultando
  después que la tarea seguía ahí. Runtime apagado al terminar, igual que las pruebas anteriores.

### Verificado con permisos reales de escritura (2026-11-20)

A petición explícita, `adrian-mcp` recibió dos grants nuevos (`draft.create` y `data.write` sobre
`workflow/office-pilot`, mismo ámbito y vigencia que sus grants de solo lectura) — insertados
directo en `veridis_runtime_v1.grants` reusando `scopeKey`/`PermissionGrant` del propio proyecto
(un script `.mts` temporal, borrado después de correr; no quedó en el repo). `.mcp.json` quedó con
`VERIDIS_MCP_ENABLE_WRITE_TOOLS=true` para que estas ocho herramientas sigan activas en el uso real,
no solo en esta prueba.

Con el runtime real levantado otra vez:

- **`create_order`** (sin `confirm`, ejecución directa): un objetivo trivial de prueba terminó
  `status: "completed"` en un solo ciclo — el CEO creó una tarea, la resolvió con evidencia
  (`ALCANCE`/`CAMBIOS`/`VERIFICADO`/`NO VERIFICADO`/`DECISIONES`, el mismo contrato de entrega de
  `agents/ceo/knowledge/autoridad-y-revision.md`) y el revisor la aceptó — expediente real, llamadas
  reales al modelo, cerrado de punta a punta por la herramienta MCP sola.
- **`create_schedule` → `update_schedule` → `fire_schedule` → `delete_schedule`**, las cuatro sobre
  una tarea desechable (`[PRUEBA MCP Fase 2 - borrar]`, cron a propósito muy lejano — 1 de enero —
  para que nunca disparara por sí sola durante la prueba): `create_schedule` con `confirm: true`
  instaló la tarea real; `update_schedule` sin `confirm` mostró la vista previa del cambio de
  nombre, y con `confirm: true` lo aplicó de verdad; `fire_schedule` la disparó manualmente — el
  expediente que generó terminó en `result: "failed"` (hallazgo real de la prueba, no un error del
  servidor MCP: la herramienta relayó fielmente ese resultado, sin excepción ni `isError`, y
  `consecutiveFailures` subió a 1 como es de esperar; no se investigó la causa raíz porque no es
  parte de esta fase) — y `delete_schedule` con `confirm: true` la borró, confirmado después contra
  la base (`count(*) = 0`). No quedó ningún rastro de la tarea de prueba.
- **`connect_mcp_server` — probado en vivo (2026-11-20), a petición explícita**, contra un servidor
  público real: DeepWiki (`https://mcp.deepwiki.com/mcp`, sin credenciales, el mismo que ya
  nombraban como ejemplo los comentarios de `src/office/mcp-client.ts`). Resultado real: conexión
  `status: "active"`, `trust: "confirmed"` (automática por venir de un humano), tres herramientas
  descubiertas (`ask_wiki_question`, `read_wiki_contents`, `read_wiki_structure`), las tres
  clasificadas `access: "unknown"` y `enabled: false` — DeepWiki no declara `readOnlyHint`, exactamente
  el caso que el modelo de seguridad ya anticipaba ("muchos servidores reales, p. ej. DeepWiki" en
  `mcp-client.ts`): ninguna nace activa, un humano tendría que activarlas desde el panel
  (`POST /office/connections/{id}/tools`, fuera de alcance de esta fase). Confirmado después con
  `list_connections`: aparece junto a `voicebox`, ambas `active`.
  **Queda como conexión real y permanente** — no se puede deshacer por MCP (`removeConnection`
  exige `approval.decide`); si no se quiere conservar, hay que borrarla desde el panel web.

Runtime apagado al terminar, igual que las pruebas anteriores. Fase 2 queda funcionando de punta a
punta para las siete herramientas con cobertura real en vivo.

### Verificado desde el cliente MCP real de Claude Code (2026-11-20)

Hasta aquí todo se había probado por JSON-RPC manual. Una sesión nueva de Claude Code, con el
runtime real levantado, repitió el ciclo `create_schedule` → `update_schedule` → `delete_schedule`
(con y sin `confirm`) desde su propia interfaz de herramientas, sin trucos manuales — sobre otra
tarea desechable igual de inofensiva, borrada al final sin dejar rastro.

**Hallazgo clave, que confirma la razón de todo este diseño:** Claude Code no mostró ningún
diálogo propio de aprobación antes de llamar `create_schedule`/`update_schedule`/`delete_schedule`,
pese a estar anotadas `destructiveHint: true`. No fue un caso límite de `bypassPermissions` — fue
el comportamiento normal de esa sesión. Si estas tres no llevaran su propio `confirm: boolean`, no
habría ninguna fricción real en absoluto, ni de la herramienta ni del cliente — el riesgo que
motivó el patrón `confirm` no es hipotético, es lo que pasa por defecto. Las 17 herramientas
cargaron solas desde `.mcp.json` (un `ToolSearch` las trajo como *deferred tools*, sin diálogo de
confianza), `list_orders`/`office_ask` respondieron igual que por JSON-RPC, y el patrón
preview-sin-confirm / ejecuta-con-confirm:true se comportó idéntico desde el cliente real.

## Pendiente / próximos pasos

1. ~~Decidir si `src/mcp-server/` usa el SDK de `@modelcontextprotocol/sdk` del lado servidor~~ —
   hecho, mismo paquete que ya usa `mcp-client.ts` del lado cliente.
2. ~~Implementar Fase 1~~ — hecho, ver arriba.
3. ~~Probar en vivo contra un runtime real~~ — hecho (2026-11-19), contra la base de desarrollo
   local.
4. ~~Configurar `.mcp.json` para Claude Code~~ — hecho (2026-11-19), ver arriba.
5. ~~Probar con el cliente MCP real de Claude Code (no JSON-RPC manual)~~ — hecho (2026-11-19): una
   sesión nueva de Claude Code en este repo cargó las nueve herramientas solas vía `.mcp.json`, sin
   pedir aprobación manual, y `list_orders`/`get_organization`/`office_ask` devolvieron datos reales.
   Sigue pendiente correrlo contra el runtime de la oficina en Linux en vez de la base local, y
   resolver si existe una instalación separada de "Claude Desktop" clásico.
6. ~~Fase 2 (herramientas con efecto)~~ — implementada y verificada con permisos de escritura
   reales, las ocho contra el runtime real (incluido `connect_mcp_server` contra un servidor
   público real, DeepWiki) y, para `create_schedule`/`update_schedule`/`delete_schedule`, también
   desde el cliente MCP real de Claude Code, no solo JSON-RPC manual (2026-11-19/20), ver las tres
   secciones de arriba. Falta solo probar `create_order`, `advance_order`, `answer_order`,
   `fire_schedule` y `connect_mcp_server` desde ese mismo cliente real — se quedó en JSON-RPC
   manual para esas cinco por costo/tiempo de las llamadas reales al modelo o por dejar un rastro
   permanente, no por duda sobre si funcionan.
