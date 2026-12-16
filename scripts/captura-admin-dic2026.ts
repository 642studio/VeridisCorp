import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { projectsCreateTaskTool } from "../src/office/core-api-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const ORDER_ID = randomUUID();
const CLIENT_ID = "67921b8d-4d77-4b38-b947-f8bdd1c279ed";
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
const REASON = "Tareas internas diciembre 2026: pendientes y dudas por especificar de los 4 clientes (checklist mensual de administracion). Creadas por Muse a peticion de Adrian";
const tasks: Array<[string, string, string, string]> = [
  ["admin-dic2026-edocta-nov", "[Admin Dic 2026] Conseguir estado de cuenta Santander noviembre 2026 (PDF) e importarlo a Core", "2026-12-05", "Sin el estado de noviembre no se puede conciliar nada de noviembre (pago de octubre de RIVI, El Retiro). El PDF lo debe pasar Adrian."],
  ["admin-dic2026-rivi-pago-oct", "[Admin Dic 2026] Confirmar fecha y monto del pago de octubre de RIVI", "2026-12-04", "El pago se recibió en noviembre (atrasado). Falta fecha y monto exactos para registrarlo. No aparece en los estados ago–oct."],
  ["admin-dic2026-rivi-cobro-nov", "[Admin Dic 2026] Seguimiento: cobro factura noviembre RIVI $6,844", "2026-12-09", "Factura CFDI E2B8CCA8 pendiente de pago. Apenas se envió al cliente."],
  ["admin-dic2026-retiro-fact-nov", "[Admin Dic 2026] Conseguir PDF/XML de la factura de noviembre de El Retiro y registrarla en Core", "2026-12-05", "La factura de noviembre apenas se le envió al cliente; en Core no está registrada. La de diciembre se envía cuando pague noviembre."],
  ["admin-dic2026-retiro-pago-dic", "[Admin Dic 2026] Confirmar si El Retiro pagó diciembre", "2026-12-05", "El Retiro no ha pagado desde noviembre. Sin pago registrado en Core."],
  ["admin-dic2026-mohoveri-cfdi", "[Admin Dic 2026] Definir si se factura (CFDI) el pago de diciembre de Mohoveri $6,960", "2026-12-05", "El ingreso del 1 dic está registrado, pero no se creó factura/CFDI."],
  ["admin-dic2026-retiro-fecha-reel", "[Admin Dic 2026] Confirmar fecha del reel de diciembre de El Retiro", "2026-12-04", "Fecha actual (15 dic) es propuesta de Muse, sin confirmar."],
  ["admin-dic2026-retiro-fecha-sesion", "[Admin Dic 2026] Confirmar fecha de la sesión fotográfica de El Retiro", "2026-12-04", "Fecha actual (10 dic) es propuesta de Muse, sin confirmar. Diciembre sí es mes de sesión (última en noviembre)."],
  ["admin-dic2026-retiro-dias-historias", "[Admin Dic 2026] Confirmar qué 3 días/semana van las historias de El Retiro", "2026-12-04", "El paquete dice 3 días por semana, sin especificar cuáles."],
  ["admin-dic2026-mohoveri-jornada", "[Admin Dic 2026] Confirmar fecha de la jornada de producción de diciembre de Mohoveri", "2026-12-04", "Fecha actual (17 dic) es propuesta de Muse, sin confirmar con Paulina."],
  ["admin-dic2026-mohoveri-preguntas", "[Admin Dic 2026] Confirmar si las preguntas de Mohoveri dan 2 o 3 videos", "2026-12-10", "Clara edita el material de preguntas; puede dar 2–3 videos. Hoy hay 2 tareas (parte 1 y 2); si da para una tercera, se agrega."],
  ["admin-dic2026-lcdc-redes", "[Admin Dic 2026] Confirmar en qué redes van los posts de LCDC", "2026-12-04", "Instagram/Facebook sin especificar."],
  ["admin-dic2026-rivi-backlog", "[Admin Dic 2026] Confirmar estatus del backlog viejo de RIVI", "2026-12-08", "Tareas sin fecha: Música Agosto 2026 y Pelea Ryan García vs Conor Benn (alta). ¿Se cierran o se mantienen?"],
  ["admin-dic2026-retiro-viejas", "[Admin Dic 2026] Confirmar estatus de las 5 tareas viejas en progreso de El Retiro", "2026-12-08", "Post Navidad, semifinal, Eventos Julio, Cata Tequila, música en vivo sept. ¿Se cierran o siguen?"],
  ["admin-dic2026-plantillas", "[Admin Dic 2026] Crear plantillas mensuales por paquete en Core", "2026-12-15", "Cada paquete con su plantilla mensual (task_templates, kind monthly) para instanciar cada mes igual, en vez de scripts sueltos."],
  ["admin-dic2026-flujo3", "[Admin Dic 2026] Publicar borrador Flujo 3 (642 Studio)", "2026-12-05", "Borrador listo desde la Fase 0. Publicar exige aprobación explícita de Adrian (nivel rojo)."],
];
console.log("CAPTURE ORDER " + ORDER_ID);
for (const [key, name, due, desc] of tasks) {
  const out = await projectsCreateTaskTool.invoke({ clientId: CLIENT_ID, operationKey: key, reason: REASON, task: { name, description: desc, priority: "normal", due_date: due } } as never, cfg);
  const p = JSON.parse(String(out));
  console.log(name + " -> " + (p.created ? "creada" : "replay") + " id=" + (p.task?.id ?? "?") + " due=" + due);
}
console.log("CAPTURE DONE");
