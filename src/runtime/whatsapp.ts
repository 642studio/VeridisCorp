import { mkdirSync } from 'node:fs';
import type { Pool } from 'pg';
import { makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, normalizeMessageContent, DisconnectReason, type WASocket } from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import type { AccessScope } from '../governance/contracts.js';
import { whatsappBridge, type OfficeRuntime } from './office-runtime.js';
import { summarizeOrder, extractOfficeFileIds, STATUS_CHECK_PATTERN } from './telegram.js';
import { getOfficeFileForDelivery } from '../office/intelligence.js';
import { maskJid, processWhatsAppOutboxOnce } from './whatsapp-outbox.js';
import {
  observeWhatsAppContact, observeWhatsAppGroup, observeWhatsAppGroupMember,
  syncWhatsAppInboundAllowed,
} from './whatsapp-contacts.js';

// Puente de WhatsApp para el chat ASISTENTE, mismo criterio que el de Telegram (telegram.ts):
// reusa summarizeOrder/STATUS_CHECK_PATTERN y el mismo OfficeRuntime que la API HTTP, nunca una
// ruta de ejecución aparte. A diferencia de Telegram, no hay token de entorno: la "credencial" es
// una sesión persistida en disco (useMultiFileAuthState, carpeta VERIDIS_WHATSAPP_AUTH_DIR) vía
// Baileys — WebSocket saliente puro hacia los servidores de WhatsApp, igual criterio de "no
// exponer superficie nueva" que el resto del proyecto (sin Puppeteer ni Chromium). Sin sesión
// previa en esa carpeta, el primer arranque imprime un QR en el log del servicio para vincular un
// número real desde WhatsApp → Dispositivos vinculados; los arranques siguientes reconectan solos.
// El bot actúa con el principal de servicio whatsappBridge (mismo patrón que
// telegramBridge/scheduler) — necesita su propio grant real en la tabla grants (una entrada más en
// permissions al aprovisionar, con {"kind":"service","id":"whatsapp-bridge"}; ver
// config/runtime-session.example.json). El mapeo chat → expediente y chat → hilo de conversación
// viven solo en memoria y sobreviven a una reconexión del socket, pero no a un reinicio del
// proceso — igual "sin recuperación al reiniciar" que Telegram y el scheduler.

export interface WhatsAppConfig {
  authDir: string;
  allowedJids: Set<string>;
  scope: AccessScope;
  // Grupo interno del equipo (jid terminado en @g.us): a diferencia de un DM, ahí el bot solo
  // reacciona si lo mencionan — un grupo contesta a todo lo que se escribe y se vuelve spam. null
  // mientras no se conozca el jid (se descubre igual que un WHATSAPP_ALLOWED_JIDS: se manda un
  // mensaje real al grupo y se busca en el log).
  teamGroupJid: string | null;
}

export function whatsappConfigFromEnv(scope: AccessScope, env: NodeJS.ProcessEnv = process.env): WhatsAppConfig | null {
  const authDir = env.VERIDIS_WHATSAPP_AUTH_DIR?.trim();
  const allowedRaw = env.WHATSAPP_ALLOWED_JIDS?.trim();
  if (!authDir || !allowedRaw) return null;
  const allowedJids = new Set(allowedRaw.split(',').map((id) => id.trim()).filter(Boolean));
  if (!allowedJids.size) return null;
  const teamGroupJid = env.WHATSAPP_TEAM_GROUP_JID?.trim() || null;
  return { authDir, allowedJids, scope, teamGroupJid };
}

const isGroupJid = (jid: string): boolean => jid.endsWith('@g.us');

// Bug real visto en vivo: tras una reconexión (código 408/515, pasa seguido), WhatsApp puede
// reentregar mensajes recientes como type !== 'notify' (p.ej. "append") — descartarlos todos sin
// mirar nada más pierde un mensaje real sin dejar rastro ni para el operador ni para quien lo
// mandó. Pero un lote no-'notify' también es como llega el historial completo al vincular un
// número nuevo (meses de chats) — procesar eso como "mensajes nuevos que contestar" sería un
// desastre. La salida: seguir ignorando un lote no-'notify', pero solo de verdad en silencio
// cuando el mensaje ya es viejo; uno de los últimos minutos sí se procesa y se deja rastro en el
// log, porque es examente el caso de "se perdió durante la reconexión".
const RECOVERABLE_WINDOW_MS = 2 * 60 * 1000;
function toMillis(ts: number | { toNumber(): number } | null | undefined): number {
  if (ts == null) return 0;
  return (typeof ts === 'number' ? ts : ts.toNumber()) * 1000;
}

// Baileys expone el jid propio con el sufijo de dispositivo (":12") que nunca aparece en
// mentionedJid ni en los jids que el operador copia del log — sin normalizar, la comparación
// nunca empata y el bot jamás se ve a sí mismo mencionado.
const normalizeJid = (jid: string): string => jid.replace(/:\d+(?=@)/, '');

// Solo extendedTextMessage trae contextInfo.mentionedJid (una mención real de WhatsApp, no una
// coincidencia de texto); un conversation message plano nunca tiene menciones.
function extractMentionedJids(msg: { message?: unknown }): string[] {
  const message = normalizeMessageContent(msg.message as Parameters<typeof normalizeMessageContent>[0]) as
    { extendedTextMessage?: { contextInfo?: { mentionedJid?: string[] } } } | null | undefined;
  return message?.extendedTextMessage?.contextInfo?.mentionedJid ?? [];
}

// Logger propio: Baileys exige un logger con esta forma (ILogger: level/child/trace/debug/info/
// warn/error), pero trae pino como dependencia transitiva suya — importarlo directo acoplaría
// este archivo a un detalle interno de Baileys que puede cambiar sin aviso. Un objeto que cumple
// la forma basta, sin sumar una dependencia nueva al proyecto. Silencia trace/debug/info/warn
// (ruido normal de protocolo), pero deja pasar error: un descifrado fallido de la sesión Signal,
// un reintento agotado, etc. no deben desaparecer sin dejar rastro en los logs del servicio.
const quietLogger = {
  level: 'error',
  child: () => quietLogger,
  trace: () => {}, debug: () => {}, info: () => {}, warn: () => {},
  error: (obj: unknown, msg?: string) => process.stderr.write(`WhatsApp (baileys): ${msg ?? ''} ${JSON.stringify(obj)}\n`),
};

// Los mensajes nuevos llegan envueltos (ephemeralMessage, viewOnceMessage, etc. — "temporales" es
// el default en chats nuevos desde hace tiempo); sin desenvolver, msg.message.conversation sale
// undefined y el mensaje se descarta en silencio. normalizeMessageContent es el propio
// desenvolvedor de Baileys, nunca una copia local de esa lista de envoltorios.
function extractText(msg: { message?: unknown }): string {
  const message = normalizeMessageContent(msg.message as Parameters<typeof normalizeMessageContent>[0]) as
    { conversation?: string; extendedTextMessage?: { text?: string } } | null | undefined;
  return (message?.conversation ?? message?.extendedTextMessage?.text ?? '').trim();
}

export interface WhatsAppBridge {
  send: (jid: string, text: string) => void;
  // Igual que send, pero espera el acuse de Baileys y devuelve el id del mensaje: es la ruta
  // del envío gobernado (whatsapp-outbox.ts), donde el resultado queda auditado por fila.
  sendAsync: (jid: string, text: string) => Promise<string | null>;
  // Mensaje por iniciativa propia al grupo de equipo (p.ej. el resultado de una rutina
  // programada) — no una respuesta a nada. No-op (con aviso en el log) sin teamGroupJid configurado.
  announce: (text: string) => void;
}

export function startWhatsAppBridge(office: OfficeRuntime, config: WhatsAppConfig, pool: Pool): WhatsAppBridge {
  mkdirSync(config.authDir, { recursive: true });

  const chatOrders = new Map<string, string>();
  // Hilo de la respuesta rápida (ask()) por chat — independiente de chatOrders, igual que Telegram.
  const chatThreads = new Map<string, string>();
  const inFlight = new Set<string>();
  const queues = new Map<string, string[]>();
  // Reasignado en cada reconexión (connect()); send() siempre lee la referencia vigente, nunca una
  // capturada de una conexión ya cerrada.
  let sock: WASocket | undefined;
  // Solo con la conexión abierta se reclaman envíos aprobados de la bandeja de salida; si el
  // socket está caído, la fila espera en 'approved' hasta reconectar o vencer, nunca se marca
  // fallida por un corte transitorio.
  let connected = false;
  let drainingOutbox = false;
  // Jid propio ya normalizado (sin sufijo de dispositivo) — se fija cuando la conexión abre;
  // sin él no se puede saber si una mención en el grupo de equipo es al bot o a otra persona.
  // Dos identidades posibles para "soy yo": sock.user.id (formato @s.whatsapp.net) y
  // sock.user.lid (formato @lid) — confirmado en vivo que WhatsApp menciona al bot dentro de un
  // grupo usando el lid, no el jid de número, así que hay que reconocerse en cualquiera de los dos.
  let myJids: Set<string> = new Set();

  const sendAsync = async (jid: string, text: string): Promise<string | null> => {
    if (!sock || !connected) throw new Error('WhatsApp no está conectado');
    const result = await sock.sendMessage(jid, { text });
    return result?.key?.id ?? null;
  };

  const send = (jid: string, text: string): void => {
    sendAsync(jid, text).catch((error: unknown) =>
      process.stderr.write(`WhatsApp: fallo mandando mensaje a ${maskJid(jid)}: ${error instanceof Error ? error.message : error}\n`));
  };

  // Despacha la bandeja de salida gobernada (envíos proactivos ya aprobados por un humano).
  // Un drenado a la vez y pocos por vuelta: el orden de llegada se respeta y un lote grande no
  // monopoliza el socket frente a las respuestas de DM.
  const drainOutbox = async (): Promise<void> => {
    if (drainingOutbox || !connected) return;
    drainingOutbox = true;
    try {
      for (let i = 0; i < 5 && connected; i += 1) {
        const result = await processWhatsAppOutboxOnce(pool, sendAsync);
        if (result.outcome === 'idle') break;
        if (result.record) {
          process.stderr.write(
            `WhatsApp: envío gobernado ${result.record.id} a ${result.record.recipientLabel} ` +
            `(${result.record.recipientMasked}): ${result.outcome}\n`,
          );
        }
      }
    } catch (error) {
      process.stderr.write(`WhatsApp: fallo despachando la bandeja de salida: ${error instanceof Error ? error.message : error}\n`);
    } finally {
      drainingOutbox = false;
    }
  };
  // Directorio vivo: al conectar se refrescan todos los grupos donde participa el número del
  // estudio (equipo, boletines de medios y demás) con su nombre real y participantes, y se
  // refleja quién puede hablar por DM. Solo observa: nunca pisa nombre/tipo/temas confirmados.
  const refreshDirectory = async (): Promise<void> => {
    if (!sock || !connected) return;
    try {
      await syncWhatsAppInboundAllowed(pool, config.scope, config.allowedJids);
      const groups = await sock.groupFetchAllParticipating();
      let groupCount = 0;
      for (const metadata of Object.values(groups)) {
        groupCount += 1;
        const isTeamGroup = metadata.id === config.teamGroupJid;
        await observeWhatsAppGroup(pool, config.scope, {
          jid: metadata.id,
          subject: metadata.subject ?? null,
          description: metadata.desc ?? null,
          participantCount: metadata.participants?.length ?? metadata.size ?? 0,
          announceOnly: Boolean(metadata.announce),
        });
        for (const participant of metadata.participants ?? []) {
          const raw = (participant as { lid?: string }).lid ?? participant.id;
          const jid = raw.includes('@') ? raw : `${raw}@lid`;
          await observeWhatsAppGroupMember(pool, config.scope, {
            groupJid: metadata.id, contactJid: jid, isAdmin: Boolean(participant.admin),
          });
          if (isTeamGroup) {
            await observeWhatsAppContact(pool, config.scope, {
              jid, inTeamGroup: true, isGroupAdmin: Boolean(participant.admin),
            });
          }
        }
      }
      process.stderr.write(`WhatsApp: directorio refrescado (${groupCount} grupos)\n`);
    } catch (error) {
      process.stderr.write(`WhatsApp: fallo refrescando el directorio: ${error instanceof Error ? error.message : error}\n`);
    }
  };
  const outboxTimer = setInterval(() => { void drainOutbox(); }, 5000);
  outboxTimer.unref();

  const announce = (text: string): void => {
    if (!config.teamGroupJid) { process.stderr.write('WhatsApp: no hay grupo de equipo configurado (WHATSAPP_TEAM_GROUP_JID), no se pudo avisar\n'); return; }
    send(config.teamGroupJid, text);
  };

  // Adjunta lo que el propio expediente generó de verdad (p. ej. finance_download_invoice_pdf) —
  // fileIds siempre vienen de extractOfficeFileIds (evidencia real del motor), nunca de algo que
  // el remitente haya podido inventar en su mensaje. Un archivo que falle al buscarse se registra
  // y se salta; nunca tumba el resto del envío.
  const sendFiles = async (jid: string, fileIds: string[]): Promise<void> => {
    for (const fileId of fileIds) {
      try {
        const file = await getOfficeFileForDelivery(pool, fileId);
        if (!file) { process.stderr.write(`WhatsApp: archivo ${fileId} no encontrado, se omite\n`); continue; }
        await sock?.sendMessage(jid, { document: file.content, mimetype: file.contentType, fileName: file.filename });
      } catch (error: unknown) {
        process.stderr.write(`WhatsApp: fallo mandando archivo ${fileId} a ${jid}: ${error instanceof Error ? error.message : error}\n`);
      }
    }
  };

  // Mismo flujo que processInBackground() en telegram.ts, chat por chat: la mayoría de mensajes se
  // contestan al instante con la respuesta rápida (ask()); solo si de verdad es trabajo (mode
  // "order") se arranca el expediente real de office/.
  const processInBackground = (jid: string, text: string): void => {
    inFlight.add(jid);
    (async () => {
      const existingOrderId = chatOrders.get(jid);
      if (existingOrderId) {
        try {
          const detail = await office.answerAsService(whatsappBridge, config.scope, existingOrderId, { answer: text });
          chatOrders.set(jid, detail.id);
          return { text: summarizeOrder(detail), fileIds: extractOfficeFileIds(detail) };
        } catch {
          // Sin pregunta pendiente que responder o expediente ya cerrado: cae al filtro rápido.
        }
      }
      const quick = await office.askAsService(whatsappBridge, config.scope, text, chatThreads.get(jid) ?? null);
      chatThreads.set(jid, quick.threadId);
      if (quick.mode === 'answer') return { text: quick.answer, fileIds: [] };
      send(jid, '👍 Lo paso a la oficina — puede tardar uno o dos minutos. Te aviso en cuanto tenga algo.');
      const detail = await office.startAsService(whatsappBridge, config.scope, quick.objective!);
      chatOrders.set(jid, detail.id);
      return { text: summarizeOrder(detail), fileIds: extractOfficeFileIds(detail) };
    })()
      .then(async ({ text, fileIds }) => { send(jid, text); await sendFiles(jid, fileIds); })
      .catch((error: unknown) => {
        process.stderr.write(`WhatsApp: fallo procesando mensaje de ${jid}: ${error instanceof Error ? error.message : error}\n`);
        send(jid, '⚠️ Algo falló procesando tu mensaje; un humano debería revisar los logs.');
      })
      .finally(() => {
        inFlight.delete(jid);
        // Un mensaje a la vez por chat; la cola es FIFO y se vacía sola, igual que Telegram.
        const queue = queues.get(jid);
        const next = queue?.shift();
        if (!next) return;
        if (!queue!.length) queues.delete(jid);
        send(jid, '👍 Ahora sigo con lo que tenías en cola.');
        processInBackground(jid, next);
      });
  };

  // Autorización ya decidida por el caller (messages.upsert): un DM pasó por allowedJids, un
  // mensaje de grupo pasó por teamGroupJid + mención. A partir de aquí es el mismo flujo para
  // ambos — el "chat" (jid) puede ser una persona o el grupo completo, da igual.
  const handleIncoming = (jid: string, text: string): void => {
    const existingOrderId = chatOrders.get(jid);
    if (STATUS_CHECK_PATTERN.test(text) && existingOrderId) {
      office.getAsService(whatsappBridge, config.scope, existingOrderId)
        .then((detail) => send(jid, summarizeOrder(detail)))
        .catch((error: unknown) => process.stderr.write(`WhatsApp: fallo consultando estado de ${jid}: ${error instanceof Error ? error.message : error}\n`));
      return;
    }
    if (inFlight.has(jid)) {
      const queue = queues.get(jid) ?? [];
      queue.push(text);
      queues.set(jid, queue);
      send(jid, `⏳ Sigo trabajando en lo anterior — lo agrego a tu cola (posición ${queue.length}). `
        + 'Si quieres ver el avance mientras tanto, pregúntame "¿cómo vas?".');
      return;
    }
    processInBackground(jid, text);
  };

  const connect = async (): Promise<void> => {
    const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ version, logger: quietLogger, auth: state });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        process.stderr.write('WhatsApp: escanea este QR desde WhatsApp → Dispositivos vinculados → Vincular dispositivo:\n');
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'close') {
        connected = false;
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        process.stderr.write(`WhatsApp: conexión cerrada (código ${statusCode}) — ¿reconectar? ${shouldReconnect}\n`);
        if (shouldReconnect) {
          connect().catch((error: unknown) => process.stderr.write(`WhatsApp: fallo reconectando: ${error instanceof Error ? error.message : error}\n`));
        } else {
          process.stderr.write(`WhatsApp: sesión cerrada desde el teléfono; borra ${config.authDir} para volver a vincular.\n`);
        }
      } else if (connection === 'open') {
        connected = true;
        myJids = new Set([sock?.user?.id, sock?.user?.lid].filter((v): v is string => Boolean(v)).map(normalizeJid));
        process.stderr.write('WhatsApp: conectado.\n');
        void drainOutbox();
        void refreshDirectory();
      }
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      for (const msg of messages) {
        if (msg.key.fromMe || !msg.key.remoteJid) continue;
        if (type !== 'notify') {
          const ageMs = Date.now() - toMillis(msg.messageTimestamp);
          if (ageMs > RECOVERABLE_WINDOW_MS) continue; // historial viejo (p.ej. vinculación nueva), se ignora en silencio
          process.stderr.write(`WhatsApp: mensaje recuperado de un lote no-notify (type=${type}), posible pérdida por reconexión\n`);
        }
        const remoteJid = msg.key.remoteJid;
        const text = extractText(msg);
        if (!text) continue;
        if (isGroupJid(remoteJid)) {
          // Un grupo que no es el de equipo (p.ej. uno de noticias) se ignora en silencio — no
          // vale la pena loguear cada mensaje de un grupo que ni siquiera queremos que conteste.
          // Mientras no haya teamGroupJid configurado, sí se loguea: así se descubre el jid real,
          // igual criterio que WHATSAPP_ALLOWED_JIDS con los DMs.
          if (remoteJid !== config.teamGroupJid) {
            if (!config.teamGroupJid) process.stderr.write(`WhatsApp: mensaje de grupo ${remoteJid} (aún sin configurar como grupo de equipo)\n`);
            continue;
          }
          // Dentro del grupo de equipo, solo se contesta si de verdad lo mencionan — todo lo
          // demás es conversación del equipo que no es para el bot.
          const mentioned = extractMentionedJids(msg).map(normalizeJid);
          if (!mentioned.some((jid) => myJids.has(jid))) continue;
          process.stderr.write(`WhatsApp: mención en el grupo de equipo (de ${msg.key.participant ?? 'remitente desconocido'})\n`);
        } else if (!config.allowedJids.has(remoteJid)) {
          // Un remitente fuera de la lista se registra en logs (para que el operador vea el jid
          // real y lo sume a WHATSAPP_ALLOWED_JIDS) pero nunca se le responde.
          process.stderr.write(`WhatsApp: mensaje de remitente no autorizado ${remoteJid}, ignorado\n`);
          continue;
        }
        void observeWhatsAppContact(pool, config.scope, {
          jid: isGroupJid(remoteJid) ? (msg.key.participant ?? remoteJid) : remoteJid,
          pushName: (msg as { pushName?: string }).pushName ?? null,
          inTeamGroup: isGroupJid(remoteJid),
        });
        handleIncoming(remoteJid, text);
      }
    });
  };

  connect().catch((error: unknown) => process.stderr.write(`WhatsApp: no pudo arrancar el puente: ${error instanceof Error ? error.message : error}\n`));

  return { send, sendAsync, announce };
}
