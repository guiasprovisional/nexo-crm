"use client";

import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import Link from "next/link";
import clsx from "clsx";
import { CheckCircle2, CircleDot, Clock3, Flame, GripVertical, RefreshCw, Search, UserRound } from "lucide-react";
import type { ContactView, ConversationView } from "@/lib/contracts";
import { analyzeConversation } from "@/lib/insights";
import { AppShell } from "@/components/AppShell";
import { ChannelIcon } from "@/components/ChannelIcon";
import { fetchApi, jsonRequest, notifyRefresh } from "@/components/api";
import { Avatar, ErrorBanner, LoadingState } from "@/components/ui";
import { SlaChip } from "@/components/inbox/SlaChip";
import { shortTime } from "@/components/inbox/format";

type Mode = "status" | "stage";
type Column = { key: string; title: string; hint: string; tone: string };

const STATUS_COLUMNS: Column[] = [
  { key: "open", title: "Abiertas", hint: "Esperan respuesta", tone: "bg-accent" },
  { key: "pending", title: "Pendientes", hint: "En espera del cliente o del equipo", tone: "bg-[#B54708]" },
  { key: "resolved", title: "Resueltas", hint: "Cerradas", tone: "bg-muted" },
];

const STAGE_COLUMNS: Column[] = [
  { key: "lead", title: "Lead", hint: "Primer contacto", tone: "bg-[#7aa7ff]" },
  { key: "qualified", title: "Calificado", hint: "Tiene interés real", tone: "bg-accent" },
  { key: "opportunity", title: "Negociando", hint: "Precio, pago o propuesta", tone: "bg-accent-deep" },
  { key: "customer", title: "Cliente", hint: "Ya compró", tone: "bg-navy" },
];

const MODE_KEY = "nexo.kanban.mode";

export default function KanbanPage() {
  const [mode, setMode] = useState<Mode>("stage");
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [contacts, setContacts] = useState<ContactView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(MODE_KEY);
    if (saved === "status" || saved === "stage") setMode(saved);
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [conv, cont] = await Promise.all([
        fetchApi<ConversationView[]>("/api/conversations?limit=500"),
        fetchApi<ContactView[]>("/api/contacts?limit=500"),
      ]);
      setConversations(conv);
      setContacts(cont);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar el tablero.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(true), 15000);
    return () => window.clearInterval(t);
  }, [load]);

  const stageByContact = useMemo(() => new Map(contacts.map((c) => [c.id, c.lifecycleStage || "lead"])), [contacts]);

  const columns = useMemo(() => {
    if (mode === "status") return STATUS_COLUMNS;
    const known = new Set(STAGE_COLUMNS.map((c) => c.key));
    const extra = [...new Set(stageByContact.values())].filter((s) => !known.has(s));
    return [...STAGE_COLUMNS, ...extra.map((s) => ({ key: s, title: s, hint: "Etapa personalizada", tone: "bg-muted" }))];
  }, [mode, stageByContact]);

  const columnOf = useCallback(
    (c: ConversationView) => (mode === "status" ? c.status : stageByContact.get(c.contactId) ?? "lead"),
    [mode, stageByContact],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations
      .filter((c) => !q || [c.contactName, c.lastMessage, ...c.labels].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }, [conversations, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, ConversationView[]>(columns.map((c) => [c.key, []]));
    for (const c of visible) map.get(columnOf(c))?.push(c);
    return map;
  }, [columns, visible, columnOf]);

  function switchMode(next: Mode) {
    setMode(next);
    window.localStorage.setItem(MODE_KEY, next);
  }

  async function moveTo(conversationId: string, target: string) {
    const conv = conversations.find((c) => c.id === conversationId);
    if (!conv || columnOf(conv) === target) return;
    setSavingId(conversationId);
    setError(null);
    // Movimiento optimista: la tarjeta cambia de columna al instante.
    const prevConvs = conversations;
    const prevContacts = contacts;
    try {
      if (mode === "status") {
        setConversations((list) => list.map((c) => (c.id === conversationId ? { ...c, status: target as ConversationView["status"] } : c)));
        await fetchApi<ConversationView>(`/api/conversations/${conversationId}`, jsonRequest("PATCH", { status: target }));
      } else {
        setContacts((list) => list.map((c) => (c.id === conv.contactId ? { ...c, lifecycleStage: target } : c)));
        await fetchApi<ContactView>(`/api/contacts/${conv.contactId}`, jsonRequest("PATCH", { lifecycleStage: target }));
      }
      notifyRefresh();
    } catch (e) {
      setConversations(prevConvs);
      setContacts(prevContacts);
      setError(e instanceof Error ? e.message : "No se pudo mover la tarjeta.");
    } finally {
      setSavingId(null);
    }
  }

  function onDrop(event: DragEvent<HTMLElement>, col: string) {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain") || dragId;
    setOverCol(null);
    setDragId(null);
    if (id) void moveTo(id, col);
  }

  return (
    <AppShell>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[0.6875rem] uppercase tracking-[0.2em] text-accent">Tablero</p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-[-0.03em] text-navy">Kanban de conversaciones</h1>
          <p className="mt-1 text-sm text-muted">Arrastra una tarjeta para cambiar {mode === "status" ? "el estado del chat" : "la etapa de venta del contacto"}. Se guarda al soltar.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
            <label htmlFor="kanban-buscar" className="sr-only">Buscar en el tablero</label>
            <input
              id="kanban-buscar"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar tarjetas…"
              className="h-9 w-52 rounded-[10px] border border-border bg-surface pl-8 pr-3 text-[0.8125rem] outline-none focus:border-accent/50"
            />
          </div>
          <div className="flex rounded-[10px] border border-border bg-surface p-0.5" role="tablist" aria-label="Agrupar por">
            {(
              [
                { v: "stage", l: "Etapa de venta" },
                { v: "status", l: "Estado" },
              ] as const
            ).map((o) => (
              <button
                key={o.v}
                type="button"
                role="tab"
                aria-selected={mode === o.v}
                onClick={() => switchMode(o.v)}
                className={clsx("rounded-lg px-3 py-1.5 text-[0.75rem] font-medium transition", mode === o.v ? "bg-navy text-white shadow" : "text-muted hover:text-text")}
              >
                {o.l}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void load()} aria-label="Actualizar" className="btn-secondary !min-h-9 !px-2.5">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" />
          </button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && conversations.length === 0 ? <LoadingState label="Armando el tablero…" /> : null}

      {!loading || conversations.length ? (
        <div className="-mx-2 flex gap-4 overflow-x-auto px-2 pb-4">
          {columns.map((col) => {
            const items = grouped.get(col.key) ?? [];
            const hot = items.filter((c) => c.priority === "urgent" || c.priority === "high").length;
            return (
              <section
                key={col.key}
                aria-label={col.title}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverCol(col.key);
                }}
                onDragLeave={() => setOverCol((c) => (c === col.key ? null : c))}
                onDrop={(e) => onDrop(e, col.key)}
                className={clsx(
                  "flex w-[290px] shrink-0 flex-col rounded-2xl border bg-surface-2/70 transition-all",
                  overCol === col.key ? "border-accent/60 bg-accent/5 shadow-[0_0_0_4px_rgb(8_102_255/0.08)]" : "border-border",
                )}
              >
                <header className="flex items-center gap-2 px-3.5 pb-2 pt-3">
                  <span className={clsx("size-2 rounded-full", col.tone)} />
                  <h2 className="font-display text-[0.875rem] font-semibold capitalize text-navy">{col.title}</h2>
                  <span className="tabular rounded-full bg-surface px-1.5 py-0.5 font-mono text-[0.625rem] text-muted ring-1 ring-border">{items.length}</span>
                  {hot ? (
                    <span className="ml-auto inline-flex items-center gap-0.5 text-[0.625rem] text-danger" title="Prioridad alta o urgente">
                      <Flame size={11} aria-hidden="true" />
                      {hot}
                    </span>
                  ) : null}
                </header>
                <p className="px-3.5 pb-2 text-[0.6875rem] text-muted">{col.hint}</p>
                <div className="flex min-h-[8rem] flex-1 flex-col gap-2 px-2 pb-3">
                  {items.map((c) => (
                    <KanbanCard
                      key={c.id}
                      conversation={c}
                      dragging={dragId === c.id}
                      saving={savingId === c.id}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", c.id);
                        e.dataTransfer.effectAllowed = "move";
                        setDragId(c.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOverCol(null);
                      }}
                      moveOptions={columns.filter((x) => x.key !== col.key)}
                      onMove={(target) => void moveTo(c.id, target)}
                    />
                  ))}
                  {items.length === 0 ? (
                    <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-border text-[0.6875rem] text-muted">
                      Suelta aquí
                    </div>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}
    </AppShell>
  );
}

function KanbanCard({
  conversation: c,
  dragging,
  saving,
  onDragStart,
  onDragEnd,
  moveOptions,
  onMove,
}: {
  conversation: ConversationView;
  dragging: boolean;
  saving: boolean;
  onDragStart: (e: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  moveOptions: Column[];
  onMove: (target: string) => void;
}) {
  const insight = useMemo(
    () => analyzeConversation([{ direction: "inbound", text: c.lastMessage }], { priority: c.priority }),
    [c.lastMessage, c.priority],
  );
  const StatusIcon = c.status === "resolved" ? CheckCircle2 : c.status === "pending" ? Clock3 : CircleDot;
  return (
    <article
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={clsx(
        "group cursor-grab rounded-xl border border-border bg-surface p-3 shadow-[0_1px_2px_rgb(20_35_60/0.05)] transition-all active:cursor-grabbing",
        "hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-[0_10px_24px_-14px_rgb(8_102_255/0.45)]",
        dragging && "rotate-1 opacity-50",
        saving && "animate-pulse",
      )}
    >
      <div className="flex items-start gap-2.5">
        <Avatar name={c.contactName} size={30} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Link href={`/inbox?c=${c.id}`} className="truncate text-[0.8125rem] font-semibold text-navy hover:text-accent" draggable={false}>
              {c.contactName}
            </Link>
            <span className="ml-auto shrink-0 font-mono text-[0.625rem] text-muted">{shortTime(c.lastMessageAt)}</span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-[0.75rem] leading-snug text-muted">{c.lastMessage || "Sin mensajes"}</p>
        </div>
        <GripVertical size={14} className="mt-0.5 shrink-0 text-border group-hover:text-muted" aria-hidden="true" />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 text-[0.625rem] text-muted ring-1 ring-border">
          <ChannelIcon channel={c.channel} size={10} />
          <StatusIcon size={10} aria-hidden="true" />
        </span>
        {insight.intent !== "saludo" ? (
          <span className={clsx("rounded-md px-1.5 py-0.5 text-[0.625rem] ring-1", insight.intent === "queja" ? "bg-danger/5 text-danger ring-danger/20" : "bg-accent/5 text-accent ring-accent/20")}>
            {insight.intentLabel}
          </span>
        ) : null}
        {c.automationMode === "human" ? (
          <span className="inline-flex items-center gap-0.5 rounded-md bg-navy/5 px-1.5 py-0.5 text-[0.625rem] text-navy">
            <UserRound size={10} aria-hidden="true" />
            Humano
          </span>
        ) : null}
        {c.slaDueAt && c.status !== "resolved" ? <SlaChip dueAt={c.slaDueAt} status={c.status} /> : null}
        {c.unread > 0 ? (
          <span className="ml-auto grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[0.625rem] font-semibold text-white shadow-[0_0_10px_rgb(8_102_255/0.5)]">{c.unread}</span>
        ) : null}
      </div>
      {/* Alternativa accesible al arrastre: mover con teclado o lector de pantalla. */}
      <label className="sr-only" htmlFor={`mover-${c.id}`}>Mover a</label>
      <select
        id={`mover-${c.id}`}
        value=""
        onChange={(e) => e.target.value && onMove(e.target.value)}
        className="sr-only focus:not-sr-only focus:mt-2 focus:w-full focus:rounded-md focus:border focus:border-border focus:px-2 focus:py-1 focus:text-[0.75rem]"
      >
        <option value="">Mover a…</option>
        {moveOptions.map((o) => (
          <option key={o.key} value={o.key}>{o.title}</option>
        ))}
      </select>
    </article>
  );
}

