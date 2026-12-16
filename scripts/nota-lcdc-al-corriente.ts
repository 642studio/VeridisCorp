import { Pool } from "pg";
import { configureCoreDb, configureCoreWriteDb, crmAddActivityNoteTool } from "../src/office/core-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
if (process.env.CORE_WRITE_DATABASE_URL) configureCoreWriteDb(new Pool({ connectionString: process.env.CORE_WRITE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const out = await crmAddActivityNoteTool.invoke({ client: "f7562a0f-b383-43d2-88f6-b513d9fc65e8", category: "nota", title: "Diciembre se trabaja sin cobro; LCDC queda al corriente", detail: "LCDC venía un mes atrasado en trabajo. Diciembre 2026 se trabaja sin cobro (cubierto por el prepago de octubre, $5,015, factura 000163) y al cierre de diciembre el cliente queda al corriente. Pago de noviembre ($5,015, factura 000170, Stripe 13 nov) también registrado." } as never, { metadata: { veridisAgentId: "pm", veridisOrderId: "nota-lcdc-corriente-20261202" } } as never);
console.log("NOTE -> " + String(out).slice(0, 300));
console.log("DONE");
