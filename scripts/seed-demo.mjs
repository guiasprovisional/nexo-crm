/**
 * Datos de DEMOSTRACIÓN para desarrollo local y clases. Todo es ficticio:
 * los nombres llevan el sufijo "(demo)" y los correos usan el dominio
 * reservado example.com. Nunca ejecutar contra producción.
 *
 *   DATABASE_URL=postgres://... node scripts/seed-demo.mjs
 *
 * Idempotente: si ya existen contactos demo, no inserta nada.
 * Contra una base remota exige --remote-ok y SEED_OWNER_PASSWORD.
 */
import "dotenv/config";
import postgres from "postgres";
import bcrypt from "bcryptjs";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Define DATABASE_URL");
const isLocalHost = () => {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};
const isRemote = /supabase|neon|vercel/i.test(url) || !isLocalHost();
if (isRemote && !process.argv.includes("--remote-ok")) {
  throw new Error("Parece una base remota. Usa --remote-ok solo si de verdad es un entorno de pruebas.");
}
const ownerPassword = process.env.SEED_OWNER_PASSWORD || "";
const isPublicPassword = !ownerPassword || ownerPassword === "nexo123" || ownerPassword.startsWith("REEMPLAZAR_");
if ((isRemote || process.env.NODE_ENV === "production") && isPublicPassword) {
  throw new Error("Define SEED_OWNER_PASSWORD (distinta de la de ejemplo) para sembrar una base remota.");
}
const sql = postgres(url, { max: 1 });
const ago = (min) => new Date(Date.now() - min * 60_000);

try {
  let [ws] = await sql`select id from workspace where slug = 'nexo'`;
  if (!ws) [ws] = await sql`insert into workspace (name, slug) values ('Nexo', 'nexo') returning id`;
  const W = ws.id;

  let [owner] = await sql`select id from agent where email = 'owner@nexo.local'`;
  if (!owner) {
    const hash = await bcrypt.hash(ownerPassword || "nexo123", 12);
    [owner] = await sql`insert into agent ("workspaceId", email, "passwordHash", "displayName", role, active)
      values (${W}, 'owner@nexo.local', ${hash}, 'Kevin (owner)', 'owner', true) returning id`;
  }

  const [{ c }] = await sql`select count(*)::int c from contact where "displayName" like '%(demo)'`;
  if (c > 0) {
    console.log("Ya hay datos demo; no se inserta nada.");
  } else {
    const agentHash = await bcrypt.hash("demo-" + Math.random().toString(36).slice(2), 12);
    let [ana] = await sql`select id from agent where email = 'ana.demo@example.com'`;
    if (!ana) [ana] = await sql`insert into agent ("workspaceId", email, "passwordHash", "displayName", role, active)
      values (${W}, 'ana.demo@example.com', ${agentHash}, 'Ana Ruiz (demo)', 'agent', true) returning id`;
    let [team] = await sql`select id from team where "workspaceId" = ${W} and name = 'Ventas'`;
    if (!team) {
      [team] = await sql`insert into team ("workspaceId", name, description) values (${W}, 'Ventas', 'Leads y cotizaciones') returning id`;
      await sql`insert into "teamMember" ("teamId", "agentId", role) values (${team.id}, ${owner.id}, 'lead'), (${team.id}, ${ana.id}, 'member')`;
    }

    const channel = async (type, ident) => {
      const [row] = await sql`select id from channel where "workspaceId" = ${W} and type = ${type}`;
      if (row) return row.id;
      const [created] = await sql`insert into channel ("workspaceId", type, "externalIdentifier", "encryptedConfig", enabled)
        values (${W}, ${type}, ${ident}, '', true) returning id`;
      return created.id;
    };
    const ch = { telegram: await channel("telegram", "demo_bot"), web: await channel("web", ""), whatsapp: await channel("whatsapp", "demo") };

    await sql`delete from label where "workspaceId" = ${W} and name in ('Cotización', 'Urgente', 'Seguimiento', 'Diplomado') and not exists (select 1 from "conversationLabel" cl where cl."labelId" = label.id)`;
    const labelRows = await sql`insert into label ("workspaceId", name, color) values
      (${W}, 'Cotización', '#0866FF'), (${W}, 'Urgente', '#D92D40'), (${W}, 'Seguimiento', '#0052CC'), (${W}, 'Diplomado', '#14233C')
      returning id, name`;
    const L = Object.fromEntries(labelRows.map((r) => [r.name, r.id]));

    const people = [
      { n: "Lucía Herrera", ch: "telegram", st: "open", pr: "urgent", lb: ["Cotización", "Urgente"], sla: 18, stage: "interested", mode: "human",
        msgs: [["in", "Hola, quisiera una cotización para 25 personas del diplomado.", 50], ["out", "¡Hola Lucía! Claro, ¿para qué fecha lo necesitan?", 44], ["in", "Para enero. ¿Tienen descuento por grupo?", 6]] },
      { n: "Marco Díaz", ch: "web", st: "open", pr: "high", lb: ["Seguimiento"], sla: 95, stage: "quote_sent", mode: "automatic",
        msgs: [["in", "Ya revisé la propuesta, me interesa el plan anual.", 130], ["out", "Perfecto, te comparto el enlace de pago.", 120], ["in", "¿Se puede facturar a empresa?", 22]] },
      { n: "Sofía Navarro", ch: "whatsapp", st: "pending", pr: "normal", lb: ["Diplomado"], sla: -12, stage: "contacted", mode: "automatic",
        msgs: [["in", "¿Cuándo inicia la siguiente generación del diplomado de n8n?", 300], ["out", "Inicia el 15 de enero. ¿Te envío el temario?", 290], ["in", "Sí, por favor.", 75]] },
      { n: "Diego Castro", ch: "telegram", st: "open", pr: "normal", lb: [], sla: 240, stage: "new", mode: "automatic",
        msgs: [["in", "Buenas tardes, ¿el bot puede conectarse con mi CRM?", 12]] },
      { n: "Valeria Ortiz", ch: "web", st: "resolved", pr: "low", lb: ["Diplomado"], sla: null, stage: "won", mode: "automatic",
        msgs: [["in", "Gracias, ya quedó mi inscripción.", 1500], ["out", "¡Bienvenida, Valeria! Nos vemos en clase.", 1490]] },
      { n: "Andrés Molina", ch: "whatsapp", st: "open", pr: "high", lb: ["Cotización"], sla: 35, stage: "negotiation", mode: "human",
        msgs: [["in", "Necesito el precio final con IVA incluido.", 40], ["out", "Te lo confirmo en unos minutos.", 33], ["in", "Gracias, quedo atento.", 3]] },
      { n: "Camila Reyes", ch: "telegram", st: "resolved", pr: "normal", lb: [], sla: null, stage: "lost", mode: "automatic",
        msgs: [["in", "Por ahora no me interesa, gracias.", 2900], ["out", "Entendido, aquí estamos cuando lo necesites.", 2880]] },
      { n: "Tomás Vega", ch: "web", st: "pending", pr: "normal", lb: ["Seguimiento"], sla: 400, stage: "interested", mode: "automatic",
        msgs: [["in", "¿Hay sesiones grabadas si falto a una clase?", 600], ["out", "Sí, todas quedan en la plataforma.", 590]] },
    ];

    // Actividad histórica para las gráficas: mensajes repartidos en 14 días.
    for (const [i, p] of people.entries()) {
      const slug = p.n.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, ".");
      const [contact] = await sql`insert into contact ("workspaceId", "externalId", "displayName", email, phone, "lifecycleStage", attributes, "lastSeenAt", "createdAt")
        values (${W}, ${"demo:" + slug}, ${p.n + " (demo)"}, ${slug + "@example.com"}, ${"+52 55 0000 00" + String(10 + i)},
          ${p.stage === "won" ? "customer" : "lead"}, ${sql.json({ empresa: "Empresa ficticia " + (i + 1), origen: p.ch })},
          ${ago(p.msgs.at(-1)[2])}, ${ago(60 * 24 * (13 - i))}) returning id`;
      const last = p.msgs.at(-1);
      const [conv] = await sql`insert into conversation ("workspaceId", "contactId", "channelId", status, priority, "automationMode", "assigneeAgentId", labels, "teamId", "slaDueAt", "resolvedAt", "lastMessageAt", "lastMessage", unread, "createdAt")
        values (${W}, ${contact.id}, ${ch[p.ch]}, ${p.st}, ${p.pr}, ${p.mode}, ${i % 2 ? ana.id : owner.id}, ${sql.json(p.lb)}, ${team.id},
          ${p.sla === null ? null : new Date(Date.now() + p.sla * 60_000)}, ${p.st === "resolved" ? ago(last[2]) : null},
          ${ago(last[2])}, ${last[1]}, ${last[0] === "in" && p.st !== "resolved" ? 1 + (i % 3) : 0}, ${ago(p.msgs[0][2])}) returning id`;
      for (const name of p.lb) await sql`insert into "conversationLabel" ("conversationId", "labelId") values (${conv.id}, ${L[name]})`;
      for (const [dir, text, min] of p.msgs) {
        await sql`insert into message ("workspaceId", "conversationId", direction, "senderType", "senderName", "bodyText", "externalMessageId", "createdAt", "occurredAt")
          values (${W}, ${conv.id}, ${dir === "in" ? "inbound" : "outbound"}, ${dir === "in" ? "contact" : "agent"},
            ${dir === "in" ? p.n + " (demo)" : "Kevin (owner)"}, ${text}, ${"demo:" + crypto.randomUUID()}, ${ago(min)}, ${ago(min)})`;
      }
      for (let d = 1; d <= 13; d++) {
        const n = (i + d * 3) % 4;
        for (let k = 0; k < n; k++) {
          const at = ago(60 * 24 * d + k * 37);
          await sql`insert into message ("workspaceId", "conversationId", direction, "senderType", "senderName", "bodyText", "externalMessageId", "createdAt", "occurredAt")
            values (${W}, ${conv.id}, ${k % 2 ? "outbound" : "inbound"}, ${k % 2 ? "agent" : "contact"}, ${k % 2 ? "Kevin (owner)" : p.n + " (demo)"},
              ${"Mensaje histórico de demostración"}, ${"demo:" + crypto.randomUUID()}, ${at}, ${at})`;
        }
      }
      const value = [0, 18000, 0, 4500, 12000, 36000, 0, 9000][i];
      await sql`insert into opportunity ("workspaceId", "contactId", title, stage, value, currency, "ownerAgentId")
        values (${W}, ${contact.id}, ${"Diplomado n8n · grupo " + (i + 1)}, ${p.stage}, ${value}, 'MXN', ${owner.id})`;
      if (i < 3) await sql`insert into note ("workspaceId", "contactId", "authorAgentId", body) values (${W}, ${contact.id}, ${owner.id}, 'Nota interna de demostración: prefiere contacto por la tarde.')`;
    }
    console.log(`Datos demo creados: ${people.length} contactos con conversaciones, etiquetas, equipo y oportunidades.`);
  }
} finally {
  await sql.end();
}
