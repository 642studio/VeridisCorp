import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb, configureCoreWriteDb, crmAddActivityNoteTool } from "../src/office/core-tools.js";
import { projectsCreateTaskTool } from "../src/office/core-api-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
if (process.env.CORE_WRITE_DATABASE_URL) configureCoreWriteDb(new Pool({ connectionString: process.env.CORE_WRITE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const ORDER_ID = randomUUID();
const CLIENT_ID = "f7562a0f-b383-43d2-88f6-b513d9fc65e8";
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
const REASON = "Paquete LCDC diciembre 2026 iniciado 1 dic: 6 posts, 1 reel, 12 historias al mes (captura por Muse a peticion de Adrian)";
const tasks: Array<[string, string, string]> = [
  ["lcdc-dic2026-reel-01", "[LCDC Dic 2026] Reel 1", "2026-12-15"],
  ["lcdc-dic2026-post-01", "[LCDC Dic 2026] Post 1", "2026-12-04"],
  ["lcdc-dic2026-post-02", "[LCDC Dic 2026] Post 2", "2026-12-08"],
  ["lcdc-dic2026-post-03", "[LCDC Dic 2026] Post 3", "2026-12-11"],
  ["lcdc-dic2026-post-04", "[LCDC Dic 2026] Post 4", "2026-12-15"],
  ["lcdc-dic2026-post-05", "[LCDC Dic 2026] Post 5", "2026-12-18"],
  ["lcdc-dic2026-post-06", "[LCDC Dic 2026] Post 6", "2026-12-22"],
  ["lcdc-dic2026-historias-s1", "[LCDC Dic 2026] Historias semana 1 (3)", "2026-12-06"],
  ["lcdc-dic2026-historias-s2", "[LCDC Dic 2026] Historias semana 2 (3)", "2026-12-13"],
  ["lcdc-dic2026-historias-s3", "[LCDC Dic 2026] Historias semana 3 (3)", "2026-12-20"],
  ["lcdc-dic2026-historias-s4", "[LCDC Dic 2026] Historias semana 4 (3)", "2026-12-27"],
];
console.log("CAPTURE ORDER " + ORDER_ID);
for (const [key, name, due] of tasks) {
  const out = await projectsCreateTaskTool.invoke({ clientId: CLIENT_ID, operationKey: key, reason: REASON, task: { name, description: "Paquete mensual La Casa del Carton iniciado 1 dic 2026: 6 posts, 1 reel y 12 historias al mes.", priority: "normal", due_date: due } } as never, cfg);
  const p = JSON.parse(String(out));
  console.log(name + " -> " + (p.created ? "creada" : "replay") + " id=" + (p.task?.id ?? "?") + " due=" + due);
}
const note = await crmAddActivityNoteTool.invoke({ client: CLIENT_ID, category: "nota", title: "Paquete diciembre 2026 iniciado (1 dic)", detail: "Paquete mensual La Casa del Carton: 6 posts, 1 reel y 12 historias al mes. Inicio 1 dic 2026. Tareas de diciembre creadas en Core por Muse a peticion de Adrian." } as never, cfg);
console.log("NOTE -> " + String(note).slice(0, 300));
console.log("CAPTURE DONE");
