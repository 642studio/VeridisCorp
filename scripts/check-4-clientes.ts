import { randomUUID } from "node:crypto";
import { crmInspectWorkspaceTool, projectsListTasksTool } from "../src/office/core-api-tools.js";
const orderId = randomUUID();
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: orderId } } as never;
const clients: Array<[string, string]> = [
  ["El Retiro", "3ee5b2c1-8df1-487a-b045-6c2edfa41b04"],
  ["Mohoveri", "3e7ed8bb-a33d-40e4-be86-a76f2d93c2a0"],
  ["Rivi Grand Hotel", "ae0a944d-ec5e-495b-9ff4-2decbc9e4b16"],
  ["La casa del cartón", "f7562a0f-b383-43d2-88f6-b513d9fc65e8"],
];
for (const [name, id] of clients) {
  const insp = await crmInspectWorkspaceTool.invoke({ clientId: id, agentId: "pm", orderId } as never, cfg);
  const parsed = JSON.parse(String(insp));
  const tasks = await projectsListTasksTool.invoke({ clientId: id, limit: 20 } as never, cfg);
  const t = JSON.parse(String(tasks));
  console.log(`=== ${name} (${id}) ===`);
  console.log(`contactos: ${parsed.contacts?.length ?? 0} | solicitudes: ${parsed.requests?.length ?? 0} | actividad: ${parsed.activity?.length ?? 0}`);
  for (const r of (parsed.requests ?? []).slice(0, 10)) console.log(`  solicitud: [${r.status}] ${r.title} (prioridad ${r.priority}, vence ${r.due_date ?? "sin fecha"})`);
  for (const a of (parsed.activity ?? []).slice(0, 5)) console.log(`  actividad: ${a.created_at?.slice(0, 10)} ${a.title}`);
  console.log(`tareas en Core: ${t.tasks?.length ?? 0}`);
  for (const task of (t.tasks ?? [])) console.log(`  tarea: [${task.status}] ${task.name}`);
}
console.log("CHECK DONE");
