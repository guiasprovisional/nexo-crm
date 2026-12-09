"use client";

export type QuickReply = { shortcut: string; title: string; body: string; custom?: boolean };

export const DEFAULT_REPLIES: QuickReply[] = [
  { shortcut: "hola", title: "Saludo", body: "¡Hola {nombre}! Soy {agente}, gracias por escribirnos. ¿En qué te puedo ayudar?" },
  { shortcut: "precio", title: "Precio y formas de pago", body: "Hola {nombre}, el programa se puede pagar de contado o a meses. ¿Te envío el desglose completo?" },
  { shortcut: "temario", title: "Enviar temario", body: "Con gusto, {nombre}. Aquí tienes el temario y el calendario de sesiones." },
  { shortcut: "pago", title: "Datos de pago", body: "Te comparto los datos para tu pago. En cuanto lo tengas, mándame el comprobante y te inscribo." },
  { shortcut: "seguimiento", title: "Seguimiento", body: "Hola {nombre}, ¿pudiste revisar la información? Quedo atento a cualquier duda." },
  { shortcut: "gracias", title: "Cierre amable", body: "¡Gracias a ti, {nombre}! Cualquier cosa aquí estoy. Que tengas excelente día." },
];

const KEY = "nexo.quickReplies.v1";

export function loadQuickReplies(): QuickReply[] {
  if (typeof window === "undefined") return DEFAULT_REPLIES;
  try {
    const custom = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as QuickReply[];
    const map = new Map(DEFAULT_REPLIES.map((r) => [r.shortcut, r]));
    for (const r of custom) map.set(r.shortcut, { ...r, custom: true });
    return [...map.values()];
  } catch {
    return DEFAULT_REPLIES;
  }
}

export function saveQuickReply(reply: QuickReply) {
  const custom = loadQuickReplies().filter((r) => r.custom && r.shortcut !== reply.shortcut);
  window.localStorage.setItem(KEY, JSON.stringify([...custom, { ...reply, custom: true }]));
}
