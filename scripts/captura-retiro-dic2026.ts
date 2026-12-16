import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { projectsCreateTaskTool } from "../src/office/core-api-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const ORDER_ID = randomUUID();
const CLIENT_ID = "3ee5b2c1-8df1-487a-b045-6c2edfa41b04";
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
const REASON = "Paquete El Retiro diciembre 2026: 1 reel, historias 3 dias/semana, sesion fotografica bimestral (ultima en noviembre, toca en diciembre), reporte mensual (captura por Muse a peticion de Adrian)";
const tasks: Array<[string, string, string]> = [
  ["retiro-dic2026-reel-01", "[El Retiro Dic 2026] Reel", "2026-12-15"],
  ["retiro-dic2026-sesion-01", "[El Retiro Dic 2026] Sesión fotográfica", "2026-12-10"],
  ["retiro-dic2026-historias-s1", "[El Retiro Dic 2026] Historias semana 1 (3 días)", "2026-12-06"],
  ["retiro-dic2026-historias-s2", "[El Retiro Dic 2026] Historias semana 2 (3 días)", "2026-12-13"],
  ["retiro-dic2026-historias-s3", "[El Retiro Dic 2026] Historias semana 3 (3 días)", "2026-12-20"],
  ["retiro-dic2026-historias-s4", "[El Retiro Dic 2026] Historias semana 4 (3 días)", "2026-12-27"],
  ["retiro-dic2026-reporte-01", "[El Retiro Dic 2026] Reporte mensual con dashboard", "2026-12-31"],
];
console.log("CAPTURE ORDER " + ORDER_ID);
for (const [key, name, due] of tasks) {
  const out = await projectsCreateTaskTool.invoke({ clientId: CLIENT_ID, operationKey: key, reason: REASON, task: { name, description: "Paquete 642 Starter El Retiro ($5,800 + IVA): 1 reel mensual, historias 3 días/semana, sesión fotográfica bimestral, reporte mensual con dashboard.", priority: "normal", due_date: due } } as never, cfg);
  const p = JSON.parse(String(out));
  console.log(name + " -> " + (p.created ? "creada" : "replay") + " id=" + (p.task?.id ?? "?") + " due=" + due);
}
console.log("CAPTURE DONE");
