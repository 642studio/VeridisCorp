import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { projectsCreateTaskTool } from "../src/office/core-api-tools.js";

// Seguimiento a clientes cargado el 17 dic 2026 a peticion de Adrian, desde el analisis de
// clientes y grupos de WhatsApp. operationKey estable: repetir no duplica.
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL }));
const ORDER_ID = randomUUID();
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
const REASON = "Seguimiento a clientes 17 dic 2026: pendientes del analisis de clientes activos y grupos de WhatsApp, cargados por Muse a peticion de Adrian para revisar status con los encargados directos.";

const CLIENTS = {
  mohoveri: "3e7ed8bb-a33d-40e4-be86-a76f2d93c2a0",
  rivi: "ae0a944d-ec5e-495b-9ff4-2decbc9e4b16",
  retiro: "3ee5b2c1-8df1-487a-b045-6c2edfa41b04",
  lcdc: "f7562a0f-b383-43d2-88f6-b513d9fc65e8",
  studio: "67921b8d-4d77-4b38-b947-f8bdd1c279ed",
} as const;

const tasks: Array<[keyof typeof CLIENTS, string, string, string, string]> = [
  ["mohoveri", "seg-20261217-moh-texas", "[Seguimiento] Paulina Texas 26 dic: confirmar ciudad, rol, permisos y chequeo de camara/microfono", "2026-12-20", "Paulina va a un evento privado grande en Texas el 26 dic y quiere grabar ella y mandar el material para editar. Confirmar ciudad, su rol, permisos para grabar/publicar y hacer chequeo previo de camara y microfono. Mensaje en mensajitos cortos, aprobado por Adrian antes de enviar."],
  ["mohoveri", "seg-20261217-moh-reel18", "[Seguimiento] Reel 18 dic: confirmar clips de Paulina y status de edicion con Clara", "2026-12-18", "Reel espontaneo de clips de Paulina. Confirmar si llegaron los 3 clips y el status de edicion con Clara; es el reel trabado a revisar."],
  ["mohoveri", "seg-20261217-moh-jornada", "[Seguimiento] Definir fecha de la jornada de produccion de 6 h con Paulina", "2026-12-22", "La jornada ampliada de 6 h sigue sin fecha confirmada; la propuesta del 17 dic probablemente se mueve. Definir fecha nueva con Paulina."],
  ["rivi", "seg-20261217-rivi-cobro-nov", "[Seguimiento] Cobrar noviembre 2026 ($6,844 con IVA) y registrar pago de octubre", "2026-12-19", "Factura de noviembre pendiente de pago. Registrar fecha y monto exactos del pago de octubre. Cobro por DM al contacto, no en el grupo."],
  ["rivi", "seg-20261217-rivi-contacto", "[Seguimiento] Identificar contacto del grupo RIVI x 642 Studio (...2713)", "2026-12-19", "Registrar nombre y rol del contacto externo del grupo en el directorio de WhatsApp de Corp. Nota: Carlos Maldonado sigue en el grupo, limpieza pendiente por decision de Adrian."],
  ["retiro", "seg-20261217-retiro-cobro", "[Seguimiento] Cobrar desde noviembre 2026 antes de facturar diciembre", "2026-12-19", "El Retiro no ha pagado desde noviembre. Cobro por DM al contacto una vez identificado."],
  ["retiro", "seg-20261217-retiro-fechas", "[Seguimiento] Definir fecha de reel, sesion fotografica y dias de historias", "2026-12-19", "Decisiones abiertas que desbloquean el trabajo de Luis: fecha del reel, fecha de la sesion y que 3 dias por semana van las historias."],
  ["retiro", "seg-20261217-retiro-contacto", "[Seguimiento] Identificar contacto del grupo El Retiro x 642 Studio Marketing (...9429)", "2026-12-19", "Registrar nombre y rol del contacto externo del grupo en el directorio de WhatsApp de Corp."],
  ["lcdc", "seg-20261217-lcdc-redes", "[Seguimiento] Definir en que redes van los posts de LCDC", "2026-12-19", "Decision pendiente de Adrian que desbloquea la publicacion de diciembre; el feed ya fue aprobado por el cliente el 14 dic."],
  ["lcdc", "seg-20261217-lcdc-contactos", "[Seguimiento] Identificar contactos del grupo LCDC - 642 Studio y quien aprueba piezas", "2026-12-19", "Contactos externos sin nombre: ...9650, ...0014 y ...1862 admin. Registrar nombres, roles y quien aprueba en el directorio de WhatsApp."],
  ["lcdc", "seg-20261217-lcdc-cobro-ene", "[Seguimiento] Preparar cobro de enero 2027 (diciembre cubierto con prepago)", "2027-01-02", "Diciembre se trabajo sin cobro por el prepago de octubre; al cierre queda al corriente y enero se cobra normal ($5,015 neto + IVA)."],
  ["studio", "seg-20261217-reactivacion", "[Seguimiento] Reactivacion de clientes viejos: mensajes semana del 22 dic y 5-9 ene", "2026-12-22", "Orden: calientes (Hollman Bess, Holiday Inn, Booye) semana del 22 dic; restaurantes (Marreros, Mesa Rica, Michoacana, Pescadito) y retail/servicios (Glow Laser, Inter Jeans, Lydeo, Holus, Sherman Morgan, PMI, AEPPA) del 5 al 9 ene. Mensaje corto y personal, oferta cerrada, maximo dos toques, registro en Core. Detalle en plan-seguimiento-clientes-2026-12-17.md."],
  ["studio", "seg-20261217-grupos-inactivos", "[Seguimiento] Deshabilitar envio a grupos de clientes inactivos y limpieza de ex-equipo", "2026-12-20", "Grupos de clientes inactivos siguen con envio habilitado en el directorio. Carlos Maldonado sigue en RIVI/Hollman/Marreros y Keeanu en 642TEAM; Adrian dejo la limpieza pendiente el 17 dic."],
];

console.log("SEGUIMIENTO ORDER " + ORDER_ID);
for (const [client, key, name, due, desc] of tasks) {
  const out = await projectsCreateTaskTool.invoke({
    clientId: CLIENTS[client], operationKey: key, reason: REASON,
    task: { name, description: desc, priority: "normal", due_date: due },
  } as never, cfg);
  const p = JSON.parse(String(out));
  console.log(`${client} ${name} -> ${p.created ? "creada" : "replay"} id=${p.task?.id ?? "?"}`);
}
console.log("SEGUIMIENTO DONE");
process.exit(0);
