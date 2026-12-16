"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Bot, Clock3, Inbox, MessagesSquare, RefreshCw, ShieldCheck } from "lucide-react";
import { CHANNEL_META, OPPORTUNITY_STAGES, type ChannelType, type ConversationView, type StatsView } from "@/lib/contracts";
import type { AnalyticsView } from "@/lib/analytics";
import { AppShell } from "@/components/AppShell";
import { ChannelIcon } from "@/components/ChannelIcon";
import { fetchApi } from "@/components/api";
import { relativeTime } from "@/components/inbox/format";
import { STAGE_LABEL } from "@/components/pipeline/stages";
import { Avatar, EmptyState, ErrorBanner, LoadingState } from "@/components/ui";
import { Heatmap, SlaRing, Sparkline, VolumeChart } from "@/components/dashboard/charts";
import { OperationSection } from "@/components/dashboard/OperationSection";

const RANGES = [7, 14, 30] as const;
const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });

function delta(now: number, prev: number) {
  if (!prev) return now ? 100 : 0;
  return Math.round(((now - prev) / prev) * 100);
}

function Trend({ value }: { value: number }) {
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-mono text-[0.625rem] ${up ? "bg-accent/10 text-accent" : "bg-surface-3 text-muted"}`}>
      <Icon size={11} strokeWidth={2} aria-hidden="true" />
      {Math.abs(value)}%
    </span>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
}

export default function DashboardPage() {
  const [range, setRange] = useState<(typeof RANGES)[number]>(14);
  const [data, setData] = useState<AnalyticsView | null>(null);
  const [stats, setStats] = useState<StatsView | null>(null);
  const [recent, setRecent] = useState<ConversationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, s, c] = await Promise.all([
        fetchApi<AnalyticsView>(`/api/analytics?days=${range}`),
        fetchApi<StatsView>("/api/stats"),
        fetchApi<ConversationView[]>("/api/conversations?limit=200"),
      ]);
      setData(a);
      setStats(s);
      setRecent([...c].sort((x, y) => y.lastMessageAt.localeCompare(x.lastMessageAt)).slice(0, 6));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar el resumen.");
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  const pipeline = useMemo(() => {
    const by = new Map(data?.pipeline.map((p) => [p.stage, p]) ?? []);
    const open = OPPORTUNITY_STAGES.filter((s) => s !== "won" && s !== "lost").map((s) => ({
      stage: s,
      count: by.get(s)?.count ?? 0,
      value: by.get(s)?.value ?? 0,
    }));
    const won = by.get("won");
    const lost = by.get("lost");
    const closed = (won?.count ?? 0) + (lost?.count ?? 0);
    return {
      open,
      openValue: open.reduce((t, s) => t + s.value, 0),
      wonValue: won?.value ?? 0,
      winRate: closed ? Math.round(((won?.count ?? 0) / closed) * 100) : null,
      max: Math.max(1, ...open.map((s) => s.count)),
    };
  }, [data]);

  const totalChannels = data?.channels.reduce((t, c) => t + c.total, 0) ?? 0;
  const maxReplies = Math.max(1, ...(data?.agents.map((a) => a.replies) ?? [1]));

  return (
    <AppShell>
      {/* Hero */}
      <section className="relative mb-6 overflow-hidden rounded-2xl bg-navy px-6 py-6 text-white sm:px-8">
        <div className="pointer-events-none absolute inset-0 opacity-60 [background:radial-gradient(600px_220px_at_85%_0%,#0866ff66,transparent),radial-gradient(400px_200px_at_0%_100%,#0866ff33,transparent)]" />
        <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:radial-gradient(#fff_1px,transparent_1px)] [background-size:18px_18px]" />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="font-mono text-[0.6875rem] uppercase tracking-[0.2em] text-white/60">Centro de mando</p>
            <h1 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">{greeting()}.</h1>
            <p className="mt-1.5 max-w-xl text-sm text-white/70">
              {stats
                ? `${stats.open} conversaciones abiertas, ${stats.pending} pendientes y ${stats.pendingApprovals} aprobaciones esperando decisión.`
                : "Cargando el pulso de tu operación…"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg bg-white/10 p-1 backdrop-blur" role="tablist" aria-label="Rango">
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="tab"
                  aria-selected={range === r}
                  onClick={() => setRange(r)}
                  className={`rounded-md px-3 py-1.5 font-mono text-xs transition ${range === r ? "bg-white text-navy shadow" : "text-white/70 hover:text-white"}`}
                >
                  {r}d
                </button>
              ))}
            </div>
            <button type="button" onClick={() => void load()} disabled={loading} aria-label="Actualizar"
              className="grid size-9 place-items-center rounded-lg bg-white/10 text-white/80 transition hover:bg-white/20">
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !data ? <LoadingState label="Calculando métricas…" /> : null}

      {data && stats ? (
        <div className={`space-y-5 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* KPIs */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: "Mensajes entrantes",
                value: data.totals.inbound,
                trend: delta(data.totals.inbound, data.totals.inboundPrev),
                icon: MessagesSquare,
                spark: data.daily.map((d) => d.inbound),
              },
              {
                label: "Conversaciones resueltas",
                value: data.totals.resolved,
                trend: delta(data.totals.resolved, data.totals.resolvedPrev),
                icon: ShieldCheck,
                spark: data.daily.map((d) => d.newConversations),
              },
              {
                label: "Primera respuesta (mediana)",
                value: data.totals.medianFirstResponseMin === null ? "—" : `${data.totals.medianFirstResponseMin} min`,
                icon: Clock3,
                spark: data.daily.map((d) => d.outbound),
              },
              {
                label: "Respuestas automatizadas",
                value: data.totals.automationShare === null ? "—" : `${data.totals.automationShare}%`,
                icon: Bot,
                spark: data.daily.map((d) => d.outbound),
              },
            ].map((k, i) => (
              <div key={k.label} className="surface animate-rise group relative overflow-hidden p-4" style={{ animationDelay: `${i * 60}ms` }}>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-muted">{k.label}</p>
                  <span className="grid size-7 place-items-center rounded-lg bg-accent/10 text-accent">
                    <k.icon size={14} strokeWidth={1.75} aria-hidden="true" />
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <p className="tabular font-display text-[1.75rem] font-semibold leading-none text-navy">{k.value}</p>
                  {"trend" in k && typeof k.trend === "number" ? <Trend value={k.trend} /> : null}
                </div>
                <Sparkline values={k.spark} className="mt-3 text-accent/70" />
              </div>
            ))}
          </div>

          {/* Operación (CRM 3.0): tarjetas + intenciones desde /api/stats */}
          <OperationSection stats={stats} />

          {/* Volumen + SLA */}
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <section className="surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-navy">Volumen de mensajes</h2>
                  <p className="text-xs text-muted">Últimos {data.rangeDays} días · pasa el cursor para ver el detalle</p>
                </div>
                <div className="flex gap-4 text-[0.6875rem] text-muted">
                  <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-accent" />Entrantes</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded border-t border-dashed border-navy" />Salientes</span>
                </div>
              </div>
              <div className="mt-4"><VolumeChart data={data.daily} /></div>
            </section>
            <section className="surface p-5">
              <h2 className="font-display text-base font-semibold text-navy">Cumplimiento de SLA</h2>
              <p className="text-xs text-muted">Primera respuesta dentro del plazo comprometido</p>
              <div className="mt-6"><SlaRing {...data.sla} /></div>
            </section>
          </div>

          {/* Heatmap + canales */}
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <section className="surface p-5">
              <h2 className="font-display text-base font-semibold text-navy">¿Cuándo escriben tus clientes?</h2>
              <p className="mb-4 text-xs text-muted">Mensajes entrantes por día y hora (hora de Ciudad de México)</p>
              <Heatmap data={data.heatmap} />
            </section>
            <section className="surface p-5">
              <h2 className="font-display text-base font-semibold text-navy">Canales</h2>
              <p className="text-xs text-muted">{totalChannels} conversaciones en total</p>
              {data.channels.length === 0 ? (
                <EmptyState icon={Inbox} title="Sin conversaciones" description="Aún no llega ningún mensaje." />
              ) : (
                <>
                  <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-surface-3">
                    {data.channels.map((c, i) => (
                      <span key={c.channel} style={{ width: `${(c.total / totalChannels) * 100}%`, opacity: 1 - i * 0.18 }} className="h-full bg-accent first:rounded-l-full" />
                    ))}
                  </div>
                  <ul className="mt-5 space-y-3">
                    {data.channels.map((c, i) => (
                      <li key={c.channel} className="flex items-center gap-3 text-[0.8125rem]">
                        <span className="size-2.5 rounded-full bg-accent" style={{ opacity: 1 - i * 0.18 }} />
                        <ChannelIcon channel={c.channel as ChannelType} size={15} className="text-muted" />
                        <span className="text-text">{CHANNEL_META[c.channel as ChannelType]?.label ?? c.channel}</span>
                        <span className="tabular ml-auto font-mono text-xs text-muted">
                          {c.total} · {Math.round((c.total / totalChannels) * 100)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          {/* Pipeline + equipo + actividad */}
          <div className="grid gap-5 xl:grid-cols-3">
            <section className="surface p-5">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-base font-semibold text-navy">Embudo comercial</h2>
                <Link href="/pipeline" className="text-xs font-medium text-accent hover:underline">Pipeline</Link>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-surface-2 p-2.5"><p className="text-[0.625rem] text-muted">En juego</p><p className="tabular mt-1 text-sm font-semibold text-navy">{money.format(pipeline.openValue)}</p></div>
                <div className="rounded-lg bg-surface-2 p-2.5"><p className="text-[0.625rem] text-muted">Ganado</p><p className="tabular mt-1 text-sm font-semibold text-navy">{money.format(pipeline.wonValue)}</p></div>
                <div className="rounded-lg bg-surface-2 p-2.5"><p className="text-[0.625rem] text-muted">Tasa de cierre</p><p className="tabular mt-1 text-sm font-semibold text-navy">{pipeline.winRate === null ? "—" : `${pipeline.winRate}%`}</p></div>
              </div>
              <ul className="mt-4 space-y-2">
                {pipeline.open.map((s, i) => (
                  <li key={s.stage} className="flex items-center gap-3">
                    <span className="w-28 shrink-0 truncate text-[0.75rem] text-muted">{STAGE_LABEL[s.stage]}</span>
                    <span className="relative h-6 flex-1">
                      <span
                        className="absolute inset-y-0 left-1/2 -translate-x-1/2 rounded-md bg-gradient-to-r from-accent to-accent-deep transition-all duration-700"
                        style={{ width: `${Math.max(6, (s.count / pipeline.max) * 100)}%`, opacity: 1 - i * 0.12 }}
                      />
                    </span>
                    <span className="tabular w-6 text-right font-mono text-xs text-navy">{s.count}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="surface p-5">
              <h2 className="font-display text-base font-semibold text-navy">Rendimiento del equipo</h2>
              <p className="text-xs text-muted">Respuestas enviadas en el periodo</p>
              <ul className="mt-4 space-y-3.5">
                {data.agents.map((a) => (
                  <li key={a.name} className="flex items-center gap-3">
                    <Avatar name={a.name} size={30} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
                        <span className="truncate font-medium text-text">{a.name}</span>
                        <span className="tabular shrink-0 font-mono text-[0.6875rem] text-muted">{a.replies} resp · {a.resolved} res</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                        <div className="h-full rounded-full bg-accent transition-all duration-700" style={{ width: `${(a.replies / maxReplies) * 100}%` }} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="surface overflow-hidden">
              <div className="flex items-center justify-between border-b border-border px-5 py-4">
                <h2 className="font-display text-base font-semibold text-navy">Actividad en vivo</h2>
                <span className="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted">
                  <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" /><span className="relative size-2 rounded-full bg-accent" /></span>
                  En vivo
                </span>
              </div>
              <ul className="divide-y divide-border">
                {recent.map((c) => (
                  <li key={c.id}>
                    <Link href={`/inbox?c=${c.id}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-2">
                      <Avatar name={c.contactName} size={30} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[0.8125rem] font-semibold text-text">{c.contactName}</span>
                          <span className="shrink-0 text-[0.6875rem] text-muted">{relativeTime(c.lastMessageAt)}</span>
                        </span>
                        <span className="block truncate text-[0.75rem] text-muted">{c.lastMessage || "Sin mensajes"}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
