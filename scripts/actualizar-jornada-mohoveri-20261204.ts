import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { projectsListTasksTool, projectsGetTaskTool, projectsUpdateTaskTool } from "../src/office/core-api-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL }));
const ORDER_ID = randomUUID();
const CLIENT_ID = "3e7ed8bb-a33d-40e4-be86-a76f2d93c2a0";
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
let after: string | undefined;
let found: any = null;
for (let i = 0; i < 10 && !found; i++) {
  const out = await projectsListTasksTool.invoke({ clientId: CLIENT_ID, limit: 20, afterId: after } as never, cfg);
  const p = JSON.parse(String(out));
  const items = p.tasks ?? p.items ?? [];
  found = items.find((t: any) => String(t.name ?? "").includes("Jornada de producción"));
  const last = items[items.length - 1];
  after = last?.id;
  if (!items.length) break;
}
if (!found) { console.log("JORNADA NO ENCONTRADA"); process.exit(1); }
console.log("ENCONTRADA id=" + found.id + " updated_at=" + found.updated_at);
const g = await projectsGetTaskTool.invoke({ clientId: CLIENT_ID, taskId: found.id } as never, cfg);
const gp = JSON.parse(String(g));
console.log("GET updated_at=" + (gp.task?.updated_at ?? gp.updated_at));
const ver = gp.task?.updated_at ?? gp.updated_at ?? found.updated_at;
const out = await projectsUpdateTaskTool.invoke({ clientId: CLIENT_ID, taskId: found.id, expectedUpdatedAt: ver, reason: "Adrian aprobó el 4 dic 2026 que la jornada entre como ampliada: 6 h efectivas en lugar de 3-4 h del contrato, sin cobro extra. Fecha y locación por confirmar con Paulina.", changes: { name: "[Mohoveri Dic 2026] Jornada de producción — ampliada 6 h", description: "Contrato: 1 jornada de producción al mes (3-4 h). Decisión de Adrian 4 dic 2026: entra como jornada ampliada de 6 h efectivas, sin cobro extra. Fecha propuesta 17 dic, por confirmar con Paulina. Locación por confirmar (tarea admin-dic2026-mohoveri-locacion). Checklist pre-sesión por confirmar (tarea admin-dic2026-mohoveri-checklist-sesion). La sesión construye banco para 60-90 días (R01-R09); en Mes 01 solo se necesitan R01-R03." } } as never, cfg);
console.log("UPDATE -> " + String(out).slice(0, 800));
console.log("DONE");
