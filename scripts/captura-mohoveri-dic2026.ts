import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { projectsCreateTaskTool } from "../src/office/core-api-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const ORDER_ID = randomUUID();
const CLIENT_ID = "3e7ed8bb-a33d-40e4-be86-a76f2d93c2a0";
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: ORDER_ID } } as never;
const REASON = "Plan diciembre 2026 Mohoveri segun contrato (3 reels profesionales + 1 espontaneo, 4 posts, 12-16 historias + 8-12 momentos, 1 jornada de produccion, guia mensual y reporte). Videos en edicion por Clara. Captura por Muse a peticion de Adrian";
const tasks: Array<[string, string, string, string]> = [
  ["moh-dic2026-reel-hatbar", "[Mohoveri Dic 2026] Reel — Acompáñanos a un evento con Hat Bar", "2026-12-08", "En edición por Clara. Reel profesional del contrato."],
  ["moh-dic2026-reel-cine", "[Mohoveri Dic 2026] Reel cinematográfico — cobertura", "2026-12-10", "En edición por Clara. Tomas de la cobertura hecha por Adrian. Reel profesional del contrato."],
  ["moh-dic2026-reel-preg1", "[Mohoveri Dic 2026] Reel — Preguntas al cliente (parte 1)", "2026-12-12", "En edición por Clara. Material de preguntas hechas al cliente. Reel profesional del contrato."],
  ["moh-dic2026-reel-preg2", "[Mohoveri Dic 2026] Reel — Preguntas al cliente (parte 2)", "2026-12-15", "En edición por Clara. El material de preguntas puede dar 2–3 videos; si da para una tercera parte, se agrega como tarea. Reel profesional del contrato."],
  ["moh-dic2026-reel-espontaneo", "[Mohoveri Dic 2026] Reel espontáneo — clips de Paulina", "2026-12-18", "Reel de clips espontáneos de Paulina, editado por 642. Contrato: 1 al mes."],
  ["moh-dic2026-post-01", "[Mohoveri Dic 2026] Post 1", "2026-12-04", "Post/carrusel del contrato (4 al mes)."],
  ["moh-dic2026-post-02", "[Mohoveri Dic 2026] Post 2", "2026-12-09", "Post/carrusel del contrato (4 al mes)."],
  ["moh-dic2026-post-03", "[Mohoveri Dic 2026] Post 3", "2026-12-14", "Post/carrusel del contrato (4 al mes)."],
  ["moh-dic2026-post-04", "[Mohoveri Dic 2026] Post 4", "2026-12-21", "Post/carrusel del contrato (4 al mes)."],
  ["moh-dic2026-historias-s1", "[Mohoveri Dic 2026] Historias semana 1 (3–4 planificadas)", "2026-12-06", "Contrato: 12–16 historias planificadas al mes + 8–12 momentos espontáneos sugeridos a Paulina."],
  ["moh-dic2026-historias-s2", "[Mohoveri Dic 2026] Historias semana 2 (3–4 planificadas)", "2026-12-13", "Contrato: 12–16 historias planificadas al mes + 8–12 momentos espontáneos sugeridos a Paulina."],
  ["moh-dic2026-historias-s3", "[Mohoveri Dic 2026] Historias semana 3 (3–4 planificadas)", "2026-12-20", "Contrato: 12–16 historias planificadas al mes + 8–12 momentos espontáneos sugeridos a Paulina."],
  ["moh-dic2026-historias-s4", "[Mohoveri Dic 2026] Historias semana 4 (3–4 planificadas)", "2026-12-27", "Contrato: 12–16 historias planificadas al mes + 8–12 momentos espontáneos sugeridos a Paulina."],
  ["moh-dic2026-jornada", "[Mohoveri Dic 2026] Jornada de producción (3–4 h)", "2026-12-17", "Contrato: 1 jornada de producción al mes (3–4 h). Fecha por confirmar con Paulina."],
  ["moh-dic2026-guia", "[Mohoveri Dic 2026] Guía mensual de contenido para Paulina", "2026-12-05", "Contrato: guía mensual de contenido para Paulina."],
  ["moh-dic2026-reporte", "[Mohoveri Dic 2026] Reporte mensual de resultados", "2026-12-31", "Contrato: reporte mensual de resultados."],
];
console.log("CAPTURE ORDER " + ORDER_ID);
for (const [key, name, due, desc] of tasks) {
  const out = await projectsCreateTaskTool.invoke({ clientId: CLIENT_ID, operationKey: key, reason: REASON, task: { name, description: desc, priority: "normal", due_date: due } } as never, cfg);
  const p = JSON.parse(String(out));
  console.log(name + " -> " + (p.created ? "creada" : "replay") + " id=" + (p.task?.id ?? "?") + " due=" + due);
}
console.log("CAPTURE DONE");
