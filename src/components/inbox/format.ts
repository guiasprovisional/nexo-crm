import { format, formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import type { ConversationStatus, Priority } from "@/lib/contracts";
import type { Tone } from "../ui";

export function relativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "sin fecha";
  return formatDistanceToNow(date, { addSuffix: true, locale: es });
}

export function clockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return format(date, "HH:mm", { locale: es });
}

export const STATUS_LABEL: Record<ConversationStatus, string> = {
  open: "Abierta",
  pending: "Pendiente",
  resolved: "Resuelta",
};

export const STATUS_TONE: Record<ConversationStatus, Tone> = {
  open: "success",
  pending: "warning",
  resolved: "neutral",
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: "Baja",
  normal: "Normal",
  high: "Alta",
  urgent: "Urgente",
};

export const PRIORITY_TONE: Record<Priority, Tone> = {
  low: "neutral",
  normal: "neutral",
  high: "warning",
  urgent: "danger",
};

export const INTENT_OPTIONS = ["ventas", "soporte", "queja", "humano", "otro"] as const;
export type IntentCategory = (typeof INTENT_OPTIONS)[number];

export const INTENT_LABEL: Record<IntentCategory, string> = {
  ventas: "Ventas",
  soporte: "Soporte",
  queja: "Queja",
  humano: "Humano",
  otro: "Otro",
};

/** Clave de intención desde la etiqueta `intencion:<cat>` (null si no hay). */
export function intentKeyFromLabels(labels: string[]): string | null {
  const found = labels.find((label) => label.startsWith("intencion:"));
  return found ? found.slice("intencion:".length).toLowerCase() : null;
}

export function intentLabel(key: string): string {
  const known = INTENT_LABEL[key as IntentCategory];
  return known ?? key.charAt(0).toUpperCase() + key.slice(1);
}

export function hasHumanAttention(labels: string[]): boolean {
  return labels.includes("atencion-humana");
}

/** Hora si es hoy, "ayer", o fecha corta. Pensado para listas densas. */
export function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (date.getTime() >= startOfToday) return format(date, "HH:mm", { locale: es });
  if (date.getTime() >= startOfToday - 86_400_000) return "ayer";
  return format(date, "d MMM", { locale: es });
}

/** Etiqueta de separador de día dentro del hilo. */
export function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (date.getTime() >= startOfToday) return "Hoy";
  if (date.getTime() >= startOfToday - 86_400_000) return "Ayer";
  return format(date, "EEEE d 'de' MMMM", { locale: es });
}
