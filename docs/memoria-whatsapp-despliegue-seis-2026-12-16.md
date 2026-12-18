# Memoria corporativa — despliegue del puente de WhatsApp a producción en SEIS

Preparado el 2026-12-16 para importar a la memoria corporativa (MEMORIA → + IMPORTAR TEXTO). Cada
`##` es una memoria aparte al importar.

## process/whatsapp-migracion-mac-a-seis

El puente de WhatsApp de VeridisCorp (`src/runtime/whatsapp.ts`) se movió del Mac local al
servidor de oficina SEIS (por Tailscale: host `veridis-oficina-ts` → `100.120.41.84`) el
2026-12-16, para pasar de pruebas locales a uso real del equipo. El runtime ya corría en SEIS bajo
`systemd` (`veridiscorp.service`, activo desde el 2026-12-12) — no fue un despliegue desde cero,
sino traer código y sesión nuevos a un servicio ya en producción (Telegram, scheduler y office/ ya
corrían ahí). Se migró la carpeta `auth_info_whatsapp/` (sesión ya vinculada al número real del
estudio) por SCP en vez de re-vincular con QR nuevo. Antes de copiarla se detuvo el proceso del Mac
para no tener dos sockets peleando por la misma sesión (WhatsApp solo permite uno).
Se verifica con: `ssh veridis-oficina-ts "systemctl status veridiscorp"` y, para confirmar que
procesó un mensaje real (los DM autorizados no dejan línea de log), consultando
`veridis_runtime_v1.assistant_messages` directo en la base del server.
Referencia: `docs/runtime-pilot.md` (mismo criterio de systemd, no nohup suelto).

## process/whatsapp-variables-env-requeridas-en-seis

Al mover el puente de WhatsApp a SEIS, el `.env` de ese checkout no tenía ninguna variable de
WhatsApp ni de OpenRouter/Groq — el servicio entró en crash-loop hasta agregar, en orden de
aparición de los errores: `VERIDIS_WHATSAPP_AUTH_DIR`, `WHATSAPP_ALLOWED_JIDS`,
`WHATSAPP_TEAM_GROUP_JID` (para que arrancara el puente), luego `OPENROUTER_API_KEY` y
`OPENROUTER_MODEL` (el perfil de modelo `routine`, default del sistema, los exige al arrancar
aunque no se use WhatsApp), y finalmente `GROQ_API_KEY`/`GROQ_MODEL` (el perfil `groq-free` también
se valida al arrancar, aunque hoy sea solo un placeholder `pending-groq-signup`, sin cuenta Groq
real). Lección: el arranque de `cli.ts` valida TODOS los perfiles de `config/models.active.json`
que tengan alguna regla o agente asignado, no solo el perfil por defecto — mover este runtime a un
entorno nuevo requiere replicar el `.env` completo de perfiles de modelo, no solo las credenciales
del servicio que se quiere activar.

## process/whatsapp-lid-distinto-por-conversacion

Bug real encontrado al probar el DM ya en SEIS: un mensaje de prueba no se procesaba (sin rastro en
log ni en la base de datos) aunque WhatsApp mostraba el dispositivo vinculado como "activo, justo
ahora". Diagnosticado con logging temporal en `messages.upsert`: el remitente real llegaba como
`58764413632514@lid` — un jid de lid **distinto** al que ya estaba autorizado para la misma persona
("adrian", `96512763781235@lid`) desde antes de migrar a la cuenta real del estudio. WhatsApp puede
asignar un `@lid` distinto para la misma conversación humana al cambiar de cuenta/número vinculado.
Lección operativa: un jid de `@lid` autorizado en una cuenta de WhatsApp **no se puede asumir
válido** tras relinkear a una cuenta distinta — hay que volver a descubrirlo con el mismo método de
siempre (mandar un mensaje real y buscarlo en el log/debug), aunque sea la misma persona física.

## process/whatsapp-nunca-entregaba-en-vivo-causa-real

Durante dos días el puente de WhatsApp en SEIS **nunca recibió un mensaje como `type=notify`**
(entrega en vivo) — todo llegaba como `type=append` (lote de sincronización, con minutos/horas de
retraso), aunque WhatsApp mostraba el dispositivo "activo, justo ahora". Al principio se pensó que
era un enfriamiento/debounce de WhatsApp por reiniciar el servicio demasiado seguido — **esa teoría
era incorrecta**. La causa real: el socket se reconectaba solo cada ~50 minutos ("stream errored
out", código 500) porque Baileys trataba un nodo `<ack class="status" type="media">` legítimo como
si fuera un `<stream:error>` fatal — un bug de la versión instalada, `@whiskeysockets/baileys`
`7.0.0-rc14` (previa a la primera versión estable, `7.0.0`, lanzada el 2026-12-01). Cada
reconexión reiniciaba el ciclo de sincronización de historial, así que el socket nunca llegaba a un
estado estable de entrega en vivo. Arreglado actualizando a `7.2.4` (`npm install
@whiskeysockets/baileys@^7.2.4`) — el changelog de 7.0.1-7.2.4 documenta justo este tipo de fixes
("keep-alive closes a dead connection", manejo de acks que antes tiraban un mensaje ya descifrado).
Confirmado en vivo: primer `type=notify` real a los ~70s de reiniciar con la versión nueva, con
respuesta del bot entregada 19s después.
Lección: ante una conexión que "se ve activa" pero no entrega eventos en vivo, revisar primero si
hay reconexiones internas periódicas en el log (no solo reinicios del servicio) antes de asumir
limitación del lado del proveedor — y revisar la versión de la librería cuando sea un release
candidate viejo.

## process/mcp-server-duplicado-resuelto-en-merge

Al mergear la rama de trabajo (`modelos-gratis-groq-openrouter`, con el puente de WhatsApp y el
servidor MCP entrante propio de VeridisCorp) contra `main`, apareció un commit en SEIS nunca
pusheado a GitHub (`fb91376`) que había creado, de forma independiente, OTRO servidor MCP en el
mismo archivo `src/mcp-server/server.ts` — de solo lectura, HTTP en `127.0.0.1:7780`, para que
"Muse" inspeccione Corp/Core (CRM, proyectos, finanzas, memoria). Ambos resolvían un problema
similar (exponer herramientas de Corp vía MCP) pero para consumidores distintos: el mío es stdio
para Claude Desktop/Code (`npm run mcp:server`); el de Muse es HTTP con token Bearer (`npm run
mcp:serve`). Se resolvió el conflicto sin perder ninguno de los dos: el mío se quedó en
`server.ts`, el de Muse pasó a `muse-admin-server.ts` (con su `cli.ts` reapuntado al nuevo nombre).
Lección: antes de mergear una rama larga contra producción, revisar si el checkout remoto tiene
commits locales nunca pusheados — pueden chocar en silencio con trabajo hecho en paralelo en otra
sesión sobre el mismo área del código.

#veridis #whatsapp #despliegue #seis #infraestructura

[[whatsapp-hub-642studio]] [[infraestructura_veridis]] [[veridiscorp-office]]
