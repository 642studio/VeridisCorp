// Piloto Fase 0, parte 2: verifica el fix de finance_list_invoices y deja el Flujo 3 en borrador.
import { Pool } from "pg";
import { configureCoreDb } from "../src/office/core-tools.js";
import { financeListInvoicesTool } from "../src/office/finance-tools.js";
if (process.env.CORE_DATABASE_URL) configureCoreDb(new Pool({ connectionString: process.env.CORE_DATABASE_URL, max: 3, connectionTimeoutMillis: 5000 }));
const cfg = { metadata: { veridisAgentId: "pm", veridisOrderId: "piloto-fase0-20261202-parte2" } } as never;
const a = await financeListInvoicesTool.invoke({ client: "642-studio", limit: 5 } as never, cfg);
console.log("--- FLUJO2 finance_list_invoices (sin filtro) ---\n" + String(a));
const b = await financeListInvoicesTool.invoke({ client: "642-studio", status: "pending", limit: 5 } as never, cfg);
console.log("--- FLUJO2 finance_list_invoices (status=pending) ---\n" + String(b));
console.log("--- FLUJO3 borrador (SIN publicar; pendiente aprobacion de Adrian) ---");
console.log("Canal: Instagram + Facebook de 642 Studio. Texto: 'Asi se ve por dentro operar una agencia con su propio sistema: Core guarda todo, VeridisCorp ejecuta y Muse supervisa. Esta semana lo pusimos a prueba en vivo.' Imagen: captura del Core o foto del equipo. Publicar SOLO con aprobacion explicita de Adrian.");
console.log("PARTE2 DONE");
