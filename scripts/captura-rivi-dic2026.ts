import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { projectsCreateTaskTool } from "../src/office/core-api-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const ORDER_ID = randomUUID();
const CLIENT_ID = "ae0a944d-ec5e-495b-9ff4-2decbc9e4b16";
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
const REASON = "Paquete RIVI diciembre 2026: 6 posts, 3 reels, 12 historias al mes (captura por Muse a peticion de Adrian; factura nov 2026 ya registrada)";
const tasks: Array<[string, string, string]> = [
  ["rivi-dic2026-reel-01", "[RIVI Dic 2026] Reel 1", "2026-12-06"],
  ["rivi-dic2026-reel-02", "[RIVI Dic 2026] Reel 2", "2026-12-14"],
  ["rivi-dic2026-reel-03", "[RIVI Dic 2026] Reel 3", "2026-12-20"],
  ["rivi-dic2026-post-01", "[RIVI Dic 2026] Post 1", "2026-12-04"],
  ["rivi-dic2026-post-02", "[RIVI Dic 2026] Post 2", "2026-12-08"],
  ["rivi-dic2026-post-03", "[RIVI Dic 2026] Post 3", "2026-12-11"],
  ["rivi-dic2026-post-04", "[RIVI Dic 2026] Post 4", "2026-12-15"],
  ["rivi-dic2026-post-05", "[RIVI Dic 2026] Post 5", "2026-12-18"],
  ["rivi-dic2026-post-06", "[RIVI Dic 2026] Post 6", "2026-12-22"],
  ["rivi-dic2026-historias-s1", "[RIVI Dic 2026] Historias semana 1 (3)", "2026-12-06"],
  ["rivi-dic2026-historias-s2", "[RIVI Dic 2026] Historias semana 2 (3)", "2026-12-13"],
  ["rivi-dic2026-historias-s3", "[RIVI Dic 2026] Historias semana 3 (3)", "2026-12-20"],
  ["rivi-dic2026-historias-s4", "[RIVI Dic 2026] Historias semana 4 (3)", "2026-12-27"],
];
console.log("CAPTURE ORDER " + ORDER_ID);
for (const [key, name, due] of tasks) {
  const out = await projectsCreateTaskTool.invoke({ clientId: CLIENT_ID, operationKey: key, reason: REASON, task: { name, description: "Paquete mensual RIVI: 6 posts, 3 reels y 12 historias al mes ($5,900 neto + IVA).", priority: "normal", due_date: due } } as never, cfg);
  const p = JSON.parse(String(out));
  console.log(name + " -> " + (p.created ? "creada" : "replay") + " id=" + (p.task?.id ?? "?") + " due=" + due);
}
console.log("CAPTURE DONE");
