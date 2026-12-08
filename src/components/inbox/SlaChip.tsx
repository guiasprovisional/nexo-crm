"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Timer } from "lucide-react";
import type { ConversationStatus } from "@/lib/contracts";

function humanize(minutes: number): string {
  const abs = Math.abs(minutes);
  if (abs < 60) return `${abs}m`;
  if (abs < 60 * 24) return `${Math.floor(abs / 60)}h ${abs % 60 ? `${abs % 60}m` : ""}`.trim();
  return `${Math.floor(abs / (60 * 24))}d`;
}

/** Cuenta regresiva del SLA, recalculada cada 30 s. Cherry cuando vence o está en riesgo. */
export function SlaChip({
  dueAt,
  status,
  compact = false,
}: {
  dueAt: string | null;
  status: ConversationStatus;
  compact?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!dueAt || status === "resolved") return null;
  const due = new Date(dueAt).getTime();
  if (Number.isNaN(due)) return null;
  const minutes = Math.round((due - now) / 60_000);
  const breached = minutes < 0;
  const risk = !breached && minutes <= 30;

  return (
    <span
      title={breached ? "SLA vencido" : "Tiempo restante del SLA"}
      className={clsx(
        "tabular inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[0.625rem] font-medium",
        breached
          ? "bg-danger text-white shadow-[0_0_12px_-2px_rgb(217_45_64/0.6)]"
          : risk
            ? "bg-danger/10 text-danger"
            : "bg-accent/[0.07] text-accent-deep",
      )}
    >
      <Timer size={10} strokeWidth={2.2} aria-hidden="true" />
      {breached ? `${compact ? "" : "Vencido "}-${humanize(minutes)}` : humanize(minutes)}
    </span>
  );
}
