import { Pool } from "pg";
import { configureCoreDb, configureCoreWriteDb, crmAddActivityNoteTool } from "../src/office/core-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
if (process.env.CORE_WRITE_DATABASE_URL) configureCoreWriteDb(new Pool({ connectionString: process.env.CORE_WRITE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const out = await crmAddActivityNoteTool.invoke({ client: "f7562a0f-b383-43d2-88f6-b513d9fc65e8", category: "nota", title: "Diciembre 2026 ya pagado por adelantado", detail: "LCDC pagó por adelantado un mes en octubre que no se le trabajó; ese pago cubre diciembre 2026 (paquete $5,015 neto/mes). Pendiente registrar la transacción con fecha y monto exactos: el pago no aparece en los estados de cuenta Santander ago–oct importados en Core, así que falta confirmar por qué vía se recibió." } as never, { metadata: { veridisAgentId: "pm", veridisOrderId: "nota-lcdc-prepago-20261202" } } as never);
console.log("NOTE -> " + String(out).slice(0, 300));
console.log("DONE");
