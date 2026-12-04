"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  Clock3,
  Inbox,
  MessagesSquare,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  CHANNEL_META,
  type ChannelType,
  type ContactView,
  type ConversationView,
  type OpportunityView,
  type StatsView,
} from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { ChannelIcon } from "@/components/ChannelIcon";
import { fetchApi } from "@/components/api";
import { relativeTime } from "@/components/inbox/format";
import { Badge, EmptyState, ErrorBanner, LoadingState, PageHeader } from "@/components/ui";

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function DashboardPage() {
  const [stats, setStats] = useState<StatsView | null>(null);
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [contacts, setContacts] = useState<ContactView[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [nextStats, nextConversations, nextContacts, nextOpportunities] = await Promise.all([
        fetchApi<StatsView>("/api/stats"),
        fetchApi<ConversationView[]>("/api/conversations?limit=500"),
        fetchApi<ContactView[]>("/api/contacts?limit=500"),
        fetchApi<OpportunityView[]>("/api/opportunities"),
      ]);
      setStats(nextStats);
      setConversations(nextConversations);
      setContacts(nextContacts);
      setOpportunities(nextOpportunities);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudo cargar el resumen. Inténtalo de nuevo."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const byChannel = useMemo(() => {
    const counts = new Map<ChannelType, number>();
    for (const conversation of conversations) {
      counts.set(conversation.channel, (counts.get(conversation.channel) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [conversations]);

  const recent = useMemo(
    () => [...conversations].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)).slice(0, 6),
    [conversations],
  );

  const maxChannel = Math.max(1, ...byChannel.map(([, total]) => total));

  return (
    <AppShell>
      <PageHeader
        eyebrow="Vista general"
        title="Dashboard"
        description="Lo que está pasando ahora en tu operación, tomado directamente de conversaciones, contactos y pipeline."
      >
        <button type="button" onClick={() => void load()} className="btn-secondary" disabled={loading}>
          <RefreshCw size={15} strokeWidth={1.75} className={loading ? "animate-spin" : ""} aria-hidden="true" />
          Actualizar
        </button>
      </PageHeader>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading ? <LoadingState label="Cargando métricas…" /> : null}

      {!loading && stats ? (
        <div className="space-y-8">
          <section aria-labelledby="metricas-titulo">
            <p className="eyebrow mb-4" id="metricas-titulo">
              Métricas del sistema
            </p>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                { label: "Conversaciones abiertas", value: stats.open, icon: Inbox, tone: "text-accent" },
                { label: "Pendientes", value: stats.pending, icon: Clock3, tone: "text-warning" },
                { label: "Resueltas", value: stats.resolved, icon: ShieldCheck, tone: "text-success" },
                { label: "Mensajes hoy", value: stats.messagesToday, icon: MessagesSquare, tone: "text-accent-deep" },
                { label: "Aprobaciones en espera", value: stats.pendingApprovals, icon: ShieldCheck, tone: "text-warning" },
                {
                  label: "Primera respuesta",
                  value: stats.avgFirstResponseMin === null ? "—" : `${stats.avgFirstResponseMin} min`,
                  icon: Activity,
                  tone: "text-muted",
                },
                { label: "Contactos", value: contacts.length, icon: Users, tone: "text-muted" },
                { label: "Oportunidades", value: opportunities.length, icon: ArrowUpRight, tone: "text-muted" },
              ].map((metric) => (
                <div key={metric.label} className="surface p-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs text-muted">{metric.label}</p>
                    <metric.icon size={16} strokeWidth={1.75} className={metric.tone} aria-hidden="true" />
                  </div>
                  <p className="tabular mt-3 font-display text-2xl font-semibold text-navy">{metric.value}</p>
                </div>
              ))}
            </div>
          </section>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <section className="surface p-5" aria-labelledby="canales-titulo">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="canales-titulo" className="text-base font-semibold text-navy">
                  Distribución por canal
                </h2>
                <Badge className="tabular">{conversations.length} conversaciones</Badge>
              </div>
              {byChannel.length === 0 ? (
                <div className="py-8">
                  <EmptyState
                    icon={Inbox}
                    title="Sin conversaciones"
                    description="Cuando llegue el primer mensaje, verás aquí su canal de origen."
                  />
                </div>
              ) : (
                <ul className="mt-5 space-y-4">
                  {byChannel.map(([channel, total]) => (
                    <li key={channel}>
                      <div className="flex items-center justify-between gap-3 text-[0.8125rem]">
                        <span className="inline-flex items-center gap-2 text-text">
                          <ChannelIcon channel={channel} size={15} className="text-muted" />
                          {CHANNEL_META[channel].label}
                        </span>
                        <span className="tabular font-mono text-xs text-muted">{total}</span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${Math.round((total / maxChannel) * 100)}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="surface overflow-hidden" aria-labelledby="actividad-titulo">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
                <h2 id="actividad-titulo" className="text-base font-semibold text-navy">
                  Actividad reciente
                </h2>
                <Link href="/inbox" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                  Abrir bandeja
                  <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
                </Link>
              </div>
              {recent.length === 0 ? (
                <EmptyState
                  icon={MessagesSquare}
                  title="Todavía no hay actividad"
                  description="Los últimos mensajes de tus conversaciones aparecerán aquí."
                />
              ) : (
                <ul className="divide-y divide-border">
                  {recent.map((conversation) => (
                    <li key={conversation.id}>
                      <Link href="/inbox" className="flex items-start gap-3 px-5 py-3.5 transition-colors hover:bg-surface-2">
                        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-surface-3 text-muted">
                          <ChannelIcon channel={conversation.channel} size={15} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="truncate text-[0.8125rem] font-semibold text-text">
                              {conversation.contactName}
                            </span>
                            <span className="shrink-0 text-[0.6875rem] text-muted">
                              {relativeTime(conversation.lastMessageAt)}
                            </span>
                          </span>
                          <span className="mt-1 block truncate text-[0.75rem] text-muted">
                            {conversation.lastMessage || "Sin mensajes"}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
