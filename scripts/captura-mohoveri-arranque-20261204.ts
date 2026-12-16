import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { projectsCreateTaskTool } from "../src/office/core-api-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL }));
const ORDER_ID = randomUUID();
const CLIENT_ID = "67921b8d-4d77-4b38-b947-f8bdd1c279ed";
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
const REASON = "Arranque Mes 01 Mohoveri diciembre 2026: confirmar jornada/locacion con Paulina y asignar responsable de copys y calendario. A peticion de Adrian, 4 dic 2026. La tarea de confirmar fecha de jornada ya existe (admin-dic2026-mohoveri-jornada, vence 4 dic); estas son las que faltaban.";
const tasks: Array<[string, string, string, string]> = [
  ["admin-dic2026-mohoveri-locacion", "[Admin Dic 2026] Confirmar locación de la Sesión 01 de Mohoveri con Paulina", "2026-12-08", "1 locación con 3 sets: A Entrevista, B Producto, C Lifestyle. Sesión 01 propuesta 17 dic (fecha por confirmar, tarea admin-dic2026-mohoveri-jornada). Jornada aprobada como ampliada: 6 h efectivas en lugar de 3-4 h del contrato, sin cobro extra."],
  ["admin-dic2026-mohoveri-checklist-sesion", "[Admin Dic 2026] Confirmar checklist pre-sesión Sesión 01 Mohoveri con Paulina", "2026-12-12", "T-5 antes del 17 dic: 6-8 sombreros protagonistas, 1 sombrero único para R06, 6-10 bandas, 10-15 accesorios autorizables; archivo Hat Bar autorizado 8-12 clips en Drive; 3 looks aprobados por foto; confirmación pública del nombre Hat Atelier; fotos por material con sus colores; canal de contacto real (contacto@mohoveri.com NO funciona); cesión de imagen."],
  ["admin-dic2026-mohoveri-resp-copys", "[Admin Dic 2026] Asignar responsable de copys y calendario de Mohoveri Mes 01", "2026-12-05", "Vacante: Carlos Maldonado ya no está en 642 y no se le puede asignar. Sin responsable, el Post 1 (vence 4 dic, aún no hecho) y la guía mensual (vence 5 dic) quedan sin dueño. Definir quién toma copys, calendario y guía mensual de Mohoveri. Edición: Clara Camacho. Coordinación: Fernando Villa. PM: Jesús Rojas."],
];
console.log("CAPTURE ORDER " + ORDER_ID);
for (const [key, name, due, desc] of tasks) {
  const out = await projectsCreateTaskTool.invoke({ clientId: CLIENT_ID, operationKey: key, reason: REASON, task: { name, description: desc, priority: "normal", due_date: due } } as never, cfg);
  const p = JSON.parse(String(out));
  console.log(name + " -> " + (p.created ? "creada" : "replay") + " id=" + (p.task?.id ?? "?") + " due=" + due);
}
console.log("CAPTURE DONE");
