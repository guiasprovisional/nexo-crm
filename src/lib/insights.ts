/**
 * Inteligencia conversacional local (sin IA externa ni costos).
 * Heurísticas transparentes: cada señal dice qué palabra la activó.
 */

export type Intent = "compra" | "precio" | "soporte" | "queja" | "informacion" | "saludo";
export type Sentiment = "positivo" | "neutral" | "negativo";

export type Insight = {
  intent: Intent;
  intentLabel: string;
  sentiment: Sentiment;
  urgency: number; // 0-100
  leadScore: number; // 0-100
  signals: string[];
  suggestions: string[];
};

type Msg = { direction: string; text: string };

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

const INTENTS: { intent: Intent; label: string; words: string[] }[] = [
  { intent: "queja", label: "Queja", words: ["queja", "molesto", "pesimo", "mal servicio", "no funciona", "reembolso", "cancelar", "estafa", "decepcion"] },
  { intent: "compra", label: "Intención de compra", words: ["inscrib", "comprar", "pagar", "apartar", "reservar", "contratar", "factur", "me interesa", "quiero entrar", "transferencia"] },
  { intent: "precio", label: "Pregunta de precio", words: ["precio", "costo", "cuanto", "descuento", "promocion", "mensualidad", "meses sin intereses", "beca"] },
  { intent: "soporte", label: "Soporte", words: ["error", "no puedo", "ayuda", "problema", "acceso", "contrasena", "plataforma", "conectar", "falla"] },
  { intent: "informacion", label: "Información", words: ["cuando", "inicia", "temario", "horario", "requisitos", "duracion", "informacion", "modalidad", "certificado"] },
];

const POSITIVE = ["gracias", "excelente", "perfecto", "genial", "me encanta", "super", "listo", "de acuerdo"];
const NEGATIVE = ["molesto", "pesimo", "mal", "nunca", "tarde", "otra vez", "no sirve", "decepcion", "horrible"];
const URGENT = ["urgente", "hoy", "ahora", "ya", "inmediato", "asap", "cuanto antes", "!!"];

const SUGGESTIONS: Record<Intent, string[]> = {
  compra: [
    "¡Excelente, {nombre}! Te comparto el enlace de inscripción y los métodos de pago.",
    "Con gusto te aparto el lugar. ¿A qué correo te envío la ficha de pago?",
  ],
  precio: [
    "Hola {nombre}, el programa tiene opciones de pago de contado y a meses. ¿Te envío el desglose?",
    "Tenemos descuento por inscripción anticipada y por grupo. ¿Cuántas personas serían?",
  ],
  soporte: [
    "Lamento el inconveniente, {nombre}. ¿Me compartes una captura del error para revisarlo?",
    "Ya lo estoy revisando con el equipo técnico. Te escribo en cuanto quede resuelto.",
  ],
  queja: [
    "Tienes toda la razón en escribirnos, {nombre}. Lo escalo ahora mismo y te doy seguimiento personal.",
    "Una disculpa por la experiencia. ¿Podemos llamarte hoy para resolverlo?",
  ],
  informacion: [
    "Hola {nombre}, te comparto el temario completo y las fechas de inicio.",
    "La modalidad es en línea con sesiones en vivo y grabadas. ¿Te envío el calendario?",
  ],
  saludo: ["¡Hola {nombre}! Gracias por escribir. ¿En qué te puedo ayudar hoy?"],
};

function hits(text: string, words: string[]) {
  return words.filter((w) => text.includes(w));
}

export function analyzeConversation(messages: Msg[], opts: { priority?: string; stage?: string } = {}): Insight {
  const inbound = messages.filter((m) => m.direction === "inbound");
  const recent = inbound.slice(-6).map((m) => norm(m.text)).join(" \n ");
  const all = inbound.map((m) => norm(m.text)).join(" \n ");
  const signals: string[] = [];

  let intent: Intent = "saludo";
  let label = "Saludo";
  let best = 0;
  for (const def of INTENTS) {
    const found = hits(recent, def.words);
    const score = found.length + (def.intent === "queja" ? 0.5 * found.length : 0);
    if (score > best) {
      best = score;
      intent = def.intent;
      label = def.label;
    }
    if (found.length) signals.push(`${def.label}: “${found[0]}”`);
  }
  if (best === 0 && inbound.length) {
    intent = "informacion";
    label = "Información";
  }

  const pos = hits(recent, POSITIVE).length;
  const neg = hits(recent, NEGATIVE).length + (intent === "queja" ? 1 : 0);
  const sentiment: Sentiment = neg > pos ? "negativo" : pos > neg ? "positivo" : "neutral";

  const urgentHits = hits(recent, URGENT);
  if (urgentHits.length) signals.push(`Urgencia: “${urgentHits[0]}”`);
  const questions = (recent.match(/\?/g) ?? []).length;
  let urgency = urgentHits.length * 22 + (sentiment === "negativo" ? 25 : 0) + Math.min(20, questions * 5);
  if (opts.priority === "urgent") urgency += 30;
  else if (opts.priority === "high") urgency += 15;
  urgency = Math.min(100, urgency);

  let lead = 20;
  lead += hits(all, INTENTS[1].words).length * 18; // compra
  lead += hits(all, INTENTS[2].words).length * 10; // precio
  lead += hits(all, INTENTS[4].words).length * 5; // info
  lead += Math.min(15, inbound.length * 2);
  if (sentiment === "positivo") lead += 8;
  if (intent === "queja") lead -= 15;
  if (opts.stage === "customer") lead += 10;
  const leadScore = Math.max(0, Math.min(100, Math.round(lead)));

  return { intent, intentLabel: label, sentiment, urgency, leadScore, signals: signals.slice(0, 4), suggestions: SUGGESTIONS[intent] };
}

export function fillTemplate(text: string, vars: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? `{${key}}`);
}
