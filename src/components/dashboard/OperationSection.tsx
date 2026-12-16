"use client";

import { useCallback, useEffect, useState } from "react";
import { Bot, Clock3, MessagesSquare, Sparkles, Timer, UserRound, type LucideIcon } from "lucide-react";
import clsx from "clsx";
import type { StatsView } from "@/lib/contracts";
import { fetchApi } from "@/components/api";
import { EmptyState } from "@/components/ui";

/**
 * Sección Operación (CRM 3.0 Fase 1) sobre StatsView de @/lib/contracts:
 * /api/stats ya publica total/aiResolved/transferredHuman/pendingHuman/
 * intents. formatCount tolera undefined en runtime y muestra "—".
 */

const INTENT_ORDER = ["ventas", "soporte", "queja", "humano", "otro"] as const;

const INTENT_META: Record<string, { label: string; bar: string }> = {
  ventas: { label: "Ventas", bar: "bg-accent" },
  soporte: { label: "Soporte", bar: "bg-info" },
  queja: { label: "Queja", bar: "bg-danger" },
  humano: { label: "Humano", bar: "bg-warning" },
  otro: { label: "Otro", bar: "bg-navy/40" },
};

function formatCount(value: number | undefined): string {
  // Number.isFinite(null) es false: cubre un null que pudiera venir en runtime.
  return value === undefined || !Number.isFinite(value) ? "—" : String(value);
}

function formatAvg(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${Number(value.toFixed(1))} min`;
}

type OperationCard = { label: string; value: string; icon: LucideIcon; toneClass: string };

type ClassificationCounts = { ai: number; rules: number };

function ClassificationPanel() {
  const [counts, setCounts] = useState<ClassificationCounts | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCounts(await fetchApi<ClassificationCounts>("/api/classification"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar la clasificación.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run() {
    setRunning(true);
    setNotice(null);
    setError(null);
    try {
      const result = await fetchApi<{ processed: number; ai: number; rules: number }>("/api/classification/run", {
        method: "POST",
      });
      setNotice(
        result.processed === 0
          ? "No hay conversaciones pendientes de clasificar."
          : `Procesadas: ${result.processed}. Con IA: ${result.ai}. Con reglas: ${result.rules}.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo clasificar.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="surface mt-5 p-5" aria-label="Clasificación con IA">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-semibold text-navy">Clasificación con IA</h3>
          <p className="text-xs text-muted">Conversaciones clasificadas por IA o solo por reglas</p>
        </div>
        <button type="button" className="btn-primary" onClick={() => void run()} disabled={running}>
          <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
          {running ? "Clasificando…" : "Clasificar con IA"}
        </button>
      </div>

      {counts && counts.ai + counts.rules === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="Aún no hay clasificaciones"
          description="Las conversaciones se clasifican al llegar mensajes o con el botón «Clasificar con IA»."
        />
      ) : (
        <dl className="mt-4 flex gap-8">
          <div>
            <dt className="text-xs text-muted">Por IA</dt>
            <dd className="tabular font-display text-[1.75rem] font-semibold text-navy">{formatCount(counts?.ai)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Por reglas</dt>
            <dd className="tabular font-display text-[1.75rem] font-semibold text-navy">{formatCount(counts?.rules)}</dd>
          </div>
        </dl>
      )}

      <p role="status" className="mt-3 text-xs text-muted">{notice}</p>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function OperationSection({ stats }: { stats: StatsView }) {
  const totalConversations = stats.total ?? stats.open + stats.pending + stats.resolved;

  const cards: OperationCard[] = [
    { label: "Total de conversaciones", value: formatCount(totalConversations), icon: MessagesSquare, toneClass: "bg-accent/10 text-accent" },
    { label: "Resueltas por IA", value: formatCount(stats.aiResolved), icon: Bot, toneClass: "bg-accent/10 text-accent" },
    { label: "Transferidas a humanos", value: formatCount(stats.transferredHuman), icon: UserRound, toneClass: "bg-accent/10 text-accent" },
    { label: "Pendientes de humano", value: formatCount(stats.pendingHuman), icon: UserRound, toneClass: "bg-warning/10 text-warning" },
    { label: "Pendientes", value: formatCount(stats.pending), icon: Clock3, toneClass: "bg-accent/10 text-accent" },
    { label: "Tiempo promedio de primera respuesta", value: formatAvg(stats.avgFirstResponseMin), icon: Timer, toneClass: "bg-accent/10 text-accent" },
  ];

  const intents = stats.intents ?? {};
  const intentRows = [
    ...INTENT_ORDER.map((key) => ({ key, count: intents[key] ?? 0 })),
    ...Object.keys(intents)
      .filter((key) => !(INTENT_ORDER as readonly string[]).includes(key))
      .sort()
      .map((key) => ({ key, count: intents[key] ?? 0 })),
  ];
  const intentsTotal = intentRows.reduce((sum, row) => sum + row.count, 0);

  return (
    <section aria-label="Operación">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-navy">Operación</h2>
        <p className="text-xs text-muted">Resumen general y clasificación por intención</p>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card, i) => (
            <div key={card.label} className="surface animate-rise p-4" style={{ animationDelay: `${i * 60}ms` }}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted">{card.label}</p>
                <span className={clsx("grid size-7 shrink-0 place-items-center rounded-lg", card.toneClass)}>
                  <card.icon size={14} strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <p className="tabular mt-3 font-display text-[1.75rem] font-semibold leading-none text-navy">{card.value}</p>
            </div>
          ))}
        </div>

        <section className="surface p-5" aria-label="Distribución de intenciones">
          <h3 className="font-display text-base font-semibold text-navy">Distribución de intenciones</h3>
          <p className="text-xs text-muted">Conversaciones clasificadas según su intención</p>
          {intentsTotal === 0 ? (
            <EmptyState
              icon={MessagesSquare}
              title="Aún no hay clasificaciones"
              description="Cuando la IA clasifique conversaciones por intención, aquí verás la distribución."
            />
          ) : (
            <ul className="mt-4 space-y-3">
              {intentRows.map((row) => {
                const pct = Math.round((row.count / intentsTotal) * 100);
                const meta = INTENT_META[row.key] ?? {
                  label: row.key.charAt(0).toUpperCase() + row.key.slice(1),
                  bar: "bg-navy/40",
                };
                return (
                  <li key={row.key} className="flex items-center gap-3 text-[0.8125rem]">
                    <span className="w-20 shrink-0 truncate text-text">{meta.label}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3" role="presentation">
                      <span className={clsx("block h-full rounded-full transition-all duration-700", meta.bar)} style={{ width: `${pct}%` }} />
                    </span>
                    <span className="tabular w-20 shrink-0 text-right font-mono text-xs text-muted">
                      {row.count} · {pct}%
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <ClassificationPanel />
    </section>
  );
}
