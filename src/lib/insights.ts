/**
 * Inteligencia conversacional local (sin IA externa ni costos).
 * Heurísticas transparentes: cada señal dice qué palabra la activó.
 */

export type Intent = "compra" | "precio" | "soporte" | "queja" | "informacion" | "saludo";
export type Sentiment = "positivo" | "neutral" | "negativo";

/** Categorías CRM 3.0 (contrato con la UI): se guardan como label `intencion:<categoria>`. */
export const CRM_INTENTS = ["ventas", "soporte", "queja", "humano", "otro"] as const;
export type CrmIntent = (typeof CRM_INTENTS)[number];

/** Mapeo contrato: compra|precio→ventas; soporte→soporte; queja→queja; informacion|saludo|sin match→otro. */
const INTENT_TO_CRM: Record<Intent, CrmIntent> = {
  compra: "ventas",
  precio: "ventas",
  soporte: "soporte",
  queja: "queja",
  informacion: "otro",
  saludo: "otro",
};

/**
 * Solicitud de humano (ES/EN), sobre texto ya normalizado (minúsculas, sin acentos).
 * Prioritaria sobre cualquier otra categoría: si el cliente pide una persona,
 * la conversación pasa a modo humano aunque también mencione compra o precio.
 */
const HUMAN_PATTERNS = [
  "hablar con una persona",
  "hablar con alguien",
  "persona real",
  "persona de verdad",
  "atencion humana",
  "encargado",
  "encargada",
  "gerente",
  "gerencia",
  "supervisor",
  "agente humano",
  "con un humano",
  "con una persona",
  "quiero una persona",
  "human agent",
  "real person",
  "real human",
  "talk to someone",
  "talk to a person",
  "speak to someone",
  "speak to a person",
];

/**
 * Frases en español con límites de palabra, para no confundir "recursos humanos",
 * "operador de montacargas" o "una persona" (respuesta a "¿cuántos son?") con pedir un humano.
 */
const HUMAN_REGEXES = [
  // "asesor", "asesora", "asesores"; no "asesorías", que es un servicio que se vende.
  /\basesor(?:a|es|as)?\b/,
  // "quiero un humano", "necesito una persona", "pásame con un operador" (no "no necesito...").
  /(?<!\bno )\b(?:quiero|quisiera|necesito|ocupo|requiero|solicito|prefiero|pasame|comunicame|transfiereme)\s+(?:(?:hablar|chatear)\s+)?(?:(?:a|con)\s+)?(?:un|una|al)\s+(?:humano|persona|operador|operadora|agente|ejecutivo|ejecutiva)\b/,
  // "hablar con un agente", "¿me comunicas con alguien?", "pasar con un ejecutivo".
  // "a" solo con verbos de contacto: "pasar a alguien mi lugar" no pide un humano.
  /\b(?:(?:hablar|chatear|platicar|comunicar|comunicas|comuniqueme|pasame|paseme|pasas|pasar|pasarme)\s+con|(?:comunicarme|transferir|transferirme|contactar)\s+(?:con|a))\s+(?:(?:un|una|algun|alguna|el|la)\s+)?(?:humano|operador|operadora|agente|ejecutivo|ejecutiva|alguien)\b/,
  // "que me atienda alguien", "atiéndame una persona".
  /\b(?:atienda|atiendame|atenderme)\s+(?:(?:un|una)\s+)?(?:humano|persona|operador|operadora|agente|alguien)\b/,
  /\bno quiero (?:seguir )?(?:hablar|hablando|chatear|chateando) con (?:(?:un|una|el) )?(?:bot|robot|maquina)\b/,
  // El mensaje completo es solo "operador", "un humano por favor", etc.
  /^\W*(?:(?:un|una) )?(?:humano|operador|operadora|agente)(?:\W*por ?fa(?:vor)?)?\W*$/,
];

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

/**
 * Clasificación por mensaje para CRM 3.0 (pura y testeable, sin red ni DB).
 * Si detecta solicitud de humano devuelve "humano" con prioridad sobre las
 * demás categorías; si no, reutiliza la lógica de intents de analyzeConversation
 * sobre un solo mensaje y mapea a las categorías CRM. También devuelve sentiment.
 */
export function classifyMessage(text: string): { intent: CrmIntent; sentiment: Sentiment } {
  const normalized = norm(text ?? "");

  const pos = hits(normalized, POSITIVE).length;
  const negBase = hits(normalized, NEGATIVE).length;
  const sentimentFor = (isQueja: boolean): Sentiment => {
    const neg = negBase + (isQueja ? 1 : 0);
    return neg > pos ? "negativo" : pos > neg ? "positivo" : "neutral";
  };

  if (
    HUMAN_PATTERNS.some((pattern) => normalized.includes(pattern)) ||
    HUMAN_REGEXES.some((pattern) => pattern.test(normalized))
  ) {
    return { intent: "humano", sentiment: sentimentFor(false) };
  }

  let intent: Intent = "saludo";
  let best = 0;
  for (const def of INTENTS) {
    const found = hits(normalized, def.words);
    const score = found.length + (def.intent === "queja" ? 0.5 * found.length : 0);
    if (score > best) {
      best = score;
      intent = def.intent;
    }
  }
  if (best === 0) intent = "saludo";

  return { intent: INTENT_TO_CRM[intent], sentiment: sentimentFor(intent === "queja") };
}

export function fillTemplate(text: string, vars: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? `{${key}}`);
}
