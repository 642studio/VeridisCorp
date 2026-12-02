// Piloto Fase 0 (2026-12-02): ejecuta los 3 flujos con las herramientas reales de Corp.
// Flujo 1: inspect_client + list/create/get/update task en Core (cliente 642 Studio, interno).
// Flujo 2: finance_get_client_summary + finance_list_invoices (solo lectura).
// Flujo 3: SOLO borrador de contenido; NO llama a publish_facebook/instagram (requiere aprobacion de Adrian).
import { randomUUID } from 'node:crypto';
import {
  crmInspectWorkspaceTool,
  projectsListTasksTool,
  projectsCreateTaskTool,
  projectsGetTaskTool,
  projectsUpdateTaskTool,
} from '../src/office/core-api-tools.js';
import { financeGetClientSummaryTool, financeListInvoicesTool } from '../src/office/finance-tools.js';

import { Pool } from "pg";
import { configureCoreDb, configureCoreWriteDb } from "../src/office/core-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
if (process.env.CORE_WRITE_DATABASE_URL) configureCoreWriteDb(new Pool({ connectionString: process.env.CORE_WRITE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const ORDER_ID = randomUUID();
const CLIENT_ID = '67921b8d-4d77-4b38-b947-f8bdd1c279ed';
const cfg = { metadata: { veridisAgentId: 'pm', veridisOrderId: ORDER_ID } } as never;
const show = (label: string, out: unknown) => {
  const s = typeof out === 'string' ? out : JSON.stringify(out);
  console.log(`--- ${label} ---\n${s.slice(0, 3000)}\n`);
};
const parse = (out: unknown) => { try { return JSON.parse(String(out)); } catch { return null; } };

console.log(`PILOT ORDER ${ORDER_ID} agent=pm client=642-studio`);
const inspect = await crmInspectWorkspaceTool.invoke({ clientId: CLIENT_ID, agentId: 'pm', orderId: ORDER_ID } as never, cfg);
show('FLUJO1 inspect_client', inspect);
const listed = await projectsListTasksTool.invoke({ clientId: CLIENT_ID, limit: 5 } as never, cfg);
show('FLUJO1 list_tasks', listed);
const created = await projectsCreateTaskTool.invoke({
  clientId: CLIENT_ID,
  operationKey: 'piloto-fase0-20261202',
  reason: 'Piloto Fase 0: verificar el flujo cliente-tarea de VeridisCorp a Core con auditoria',
  task: { name: '[Piloto Fase 0] Verificar flujo Core-Corp', description: 'Tarea creada por el piloto de la Fase 0 (2 dic 2026). Si el flujo funciona, se marca done en el mismo piloto.', priority: 'normal' },
} as never, cfg);
show('FLUJO1 create_task', created);
const c = parse(created);
const taskId = c?.task?.id ?? c?.id ?? c?.taskId ?? null;
console.log('TASK_ID:', taskId);
if (taskId) {
  const got = await projectsGetTaskTool.invoke({ clientId: CLIENT_ID, taskId } as never, cfg);
  show('FLUJO1 get_task', got);
  const g = parse(got);
  const updatedAt = g?.task?.updated_at ?? g?.updated_at ?? null;
  console.log('EXPECTED_UPDATED_AT:', updatedAt);
  if (updatedAt) {
    const updated = await projectsUpdateTaskTool.invoke({
      clientId: CLIENT_ID, taskId, expectedUpdatedAt: updatedAt,
      reason: 'Piloto Fase 0: flujo verificado de punta a punta, se cierra la tarea piloto',
      changes: { status: 'done' },
    } as never, cfg);
    show('FLUJO1 update_task->done', updated);
  }
}
const fin = await financeGetClientSummaryTool.invoke({ client: '642-studio' } as never, cfg);
show('FLUJO2 finance_get_client_summary', fin);
const inv = await financeListInvoicesTool.invoke({ client: '642-studio', limit: 5 } as never, cfg);
show('FLUJO2 finance_list_invoices', inv);
console.log('--- FLUJO3 borrador (SIN publicar; pendiente aprobacion de Adrian) ---');
console.log('Borrador IG/FB para 642 Studio: "Asi se ve por dentro operar una agencia con su propio sistema: Core guarda todo, VeridisCorp ejecuta y Muse supervisa. Esta semana lo pusimos a prueba en vivo." + foto del equipo / captura del Core. Publicar SOLO con aprobacion explicita de Adrian.');
console.log('PILOT DONE');
