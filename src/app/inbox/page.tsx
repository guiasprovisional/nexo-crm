"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { CheckCircle2, Clock3, Inbox as InboxIcon, Keyboard, Search, ShieldCheck, SlidersHorizontal, UserRound, X } from "lucide-react";
import {
  CHANNEL_META,
  SSE_EVENTS,
  type AgentView,
  type ApprovalView,
  type ChannelType,
  type ContactView,
  type ConversationStatus,
  type ConversationView,
  type LabelView,
  type MessageView,
} from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { OPEN_CONVERSATION_EVENT } from "@/components/CommandPalette";
import { fetchApi, jsonRequest, notifyRefresh } from "@/components/api";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui";
import { ConversationItem } from "@/components/inbox/ConversationItem";
import { analyzeConversation } from "@/lib/insights";
import { DetailsPanel } from "@/components/inbox/DetailsPanel";
import { type ConversationPatch } from "@/components/inbox/ConversationControls";
import { Thread, type ThreadHandle } from "@/components/inbox/Thread";
import { INTENT_LABEL, INTENT_OPTIONS, STATUS_LABEL, type IntentCategory } from "@/components/inbox/format";

type StatusFilter = "all" | ConversationStatus;
type MobileStep = "list" | "thread" | "panel";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "Todas" },
  { value: "open", label: STATUS_LABEL.open },
  { value: "pending", label: STATUS_LABEL.pending },
  { value: "resolved", label: STATUS_LABEL.resolved },
];

const CHANNEL_OPTIONS = Object.keys(CHANNEL_META) as ChannelType[];

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function InboxPage() {
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [activeConversation, setActiveConversation] = useState<ConversationView | null>(null);
  const [messages, setMessages] = useState<MessageView[]>([]);
  const [contact, setContact] = useState<ContactView | null>(null);
  const [approvals, setApprovals] = useState<ApprovalView[]>([]);
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [labels, setLabels] = useState<LabelView[]>([]);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [channelFilter, setChannelFilter] = useState<ChannelType | "all">("all");
  const [intentFilter, setIntentFilter] = useState<IntentCategory | "all">("all");
  const [labelFilter, setLabelFilter] = useState("");
  const [countsConversations, setCountsConversations] = useState<ConversationView[]>([]);
  const [query, setQuery] = useState("");
  const [mobileStep, setMobileStep] = useState<MobileStep>("list");
  const [streamMode, setStreamMode] = useState<"live" | "polling">("live");

  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [patchError, setPatchError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [patching, setPatching] = useState(false);
  const [bulk, setBulk] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [notesVersion, setNotesVersion] = useState(0);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const threadRef = useRef<ThreadHandle>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const loadConversations = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingList(true);
      try {
        // Filtros server-side (status/channel/label/intent en la query). La búsqueda
        // por texto sigue en cliente sobre el resultado ya segmentado.
        const buildUrl = (withStatus: boolean) => {
          const params = new URLSearchParams();
          if (withStatus && statusFilter !== "all") params.set("status", statusFilter);
          if (channelFilter !== "all") params.set("channel", channelFilter);
          if (labelFilter) params.set("label", labelFilter);
          if (intentFilter !== "all") params.set("intent", intentFilter);
          params.set("limit", "500");
          return `/api/conversations?${params.toString()}`;
        };
        const mainPromise = fetchApi<ConversationView[]>(buildUrl(true));
        let list: ConversationView[];
        if (statusFilter === "all") {
          list = await mainPromise;
          setCountsConversations(list);
        } else {
          // Segunda lectura sin status para que los contadores de pestaña sigan siendo reales.
          const [main, counts] = await Promise.all([mainPromise, fetchApi<ConversationView[]>(buildUrl(false))]);
          list = main;
          setCountsConversations(counts);
        }
        setConversations(list);
        const fromUrl = new URLSearchParams(window.location.search).get("c");
        setSelectedId((current) => current ?? (fromUrl && list.some((item) => item.id === fromUrl) ? fromUrl : list.find((item) => item.status !== "resolved")?.id ?? list[0]?.id ?? null));
        setListError(null);
      } catch (error) {
        setListError(messageFrom(error, "No se pudieron cargar las conversaciones."));
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [statusFilter, channelFilter, labelFilter, intentFilter],
  );

  const loadApprovals = useCallback(async () => {
    try {
      const list = await fetchApi<ApprovalView[]>("/api/approvals?status=pending");
      setApprovals(list);
      setApprovalError(null);
    } catch (error) {
      setApprovalError(messageFrom(error, "No se pudo cargar la bandeja de aprobaciones."));
    }
  }, []);

  const loadOptions = useCallback(async () => {
    try {
      const [agentList, labelList] = await Promise.all([
        fetchApi<AgentView[]>("/api/agents"),
        fetchApi<LabelView[]>("/api/labels"),
      ]);
      setAgents(agentList);
      setLabels(labelList);
    } catch {
      // Los selectores siguen siendo utilizables con las opciones ya cargadas.
    }
  }, []);

  const loadThread = useCallback(async (id: string, silent = false) => {
    if (!silent) setLoadingThread(true);
    try {
      const detail = await fetchApi<{ conversation: ConversationView; messages: MessageView[] }>(
        `/api/conversations/${id}`,
      );
      setActiveConversation(detail.conversation);
      setMessages(Array.isArray(detail.messages) ? detail.messages : []);
      setComposerError(null);
      try {
        const found = await fetchApi<ContactView>(`/api/contacts/${detail.conversation.contactId}`);
        setContact(found);
      } catch {
        setContact(null);
      }
    } catch (error) {
      setComposerError(messageFrom(error, "No se pudo cargar esta conversación."));
    } finally {
      if (!silent) setLoadingThread(false);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    void loadApprovals();
    void loadOptions();
  }, [loadApprovals, loadOptions]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    if (!selectedId) {
      setActiveConversation(null);
      setMessages([]);
      setContact(null);
      return;
    }
    void loadThread(selectedId);
  }, [selectedId, loadThread]);

  const refreshRef = useRef<() => void>(() => {});
  useEffect(() => {
    refreshRef.current = () => {
      void loadConversations(true);
      void loadApprovals();
      const id = selectedIdRef.current;
      if (id) void loadThread(id, true);
    };
  }, [loadConversations, loadApprovals, loadThread]);

  useEffect(() => {
    let disposed = false;
    let source: EventSource | null = null;
    let pollTimer: number | null = null;
    let reconnectTimer: number | null = null;

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      if (pollTimer !== null || disposed) return;
      pollTimer = window.setInterval(() => refreshRef.current(), 5000);
    };

    const connect = () => {
      if (disposed) return;
      if (typeof EventSource === "undefined") {
        setStreamMode("polling");
        startPolling();
        return;
      }

      const next = new EventSource("/api/stream");
      source = next;

      next.onopen = () => {
        if (disposed) {
          next.close();
          return;
        }
        stopPolling();
        setStreamMode("live");
      };

      next.onerror = () => {
        next.close();
        if (source === next) source = null;
        if (disposed) return;
        setStreamMode("polling");
        startPolling();
        if (reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 15_000);
        }
      };

      for (const event of Object.values(SSE_EVENTS)) {
        next.addEventListener(event, () => refreshRef.current());
      }
    };

    connect();
    return () => {
      disposed = true;
      stopPolling();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      source?.close();
    };
  }, []);

  const searched = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es");
    return conversations.filter(
      (item) =>
        (statusFilter === "all" || item.status === statusFilter) &&
        (channelFilter === "all" || item.channel === channelFilter) &&
        (intentFilter === "all" || item.labels.includes(`intencion:${intentFilter}`)) &&
        (!labelFilter || item.labels.includes(labelFilter)) &&
        (!needle ||
          [item.contactName, item.lastMessage, item.subject ?? "", item.channel, ...item.labels].some((value) =>
            value.toLocaleLowerCase("es").includes(needle),
          )),
    );
  }, [conversations, query, channelFilter, statusFilter, intentFilter, labelFilter]);

  const counts = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es");
    const source = countsConversations.filter(
      (item) =>
        !needle ||
        [item.contactName, item.lastMessage, item.subject ?? "", item.channel, ...item.labels].some((value) =>
          value.toLocaleLowerCase("es").includes(needle),
        ),
    );
    const result: Record<StatusFilter, number> = { all: source.length, open: 0, pending: 0, resolved: 0 };
    for (const item of source) result[item.status] += 1;
    return result;
  }, [countsConversations, query]);

  const filtered = useMemo(
    () =>
      [...searched].sort((a, b) => {
        const unread = Number(b.unread > 0) - Number(a.unread > 0);
        return unread || new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
      }),
    [searched],
  );

  const hasActiveFilters =
    statusFilter !== "all" || channelFilter !== "all" || intentFilter !== "all" || labelFilter !== "" || query.trim() !== "";

  function clearFilters() {
    setStatusFilter("all");
    setChannelFilter("all");
    setIntentFilter("all");
    setLabelFilter("");
    setQuery("");
  }

  const labelColors = useMemo(() => Object.fromEntries(labels.map((label) => [label.name, label.color])), [labels]);

  const labelOptions = useMemo(() => {
    const names = labels.map((label) => label.name);
    if (labelFilter && !names.includes(labelFilter)) names.unshift(labelFilter);
    return names;
  }, [labels, labelFilter]);

  async function handleSend(text: string) {
    if (!selectedId) return;
    setSending(true);
    setComposerError(null);
    try {
      const created = await fetchApi<MessageView>(
        `/api/conversations/${selectedId}/messages`,
        jsonRequest("POST", { text }),
      );
      setMessages((current) => (current.some((item) => item.id === created.id) ? current : [...current, created]));
      notifyRefresh();
      void loadConversations(true);
    } catch (error) {
      setComposerError(messageFrom(error, "No se pudo enviar el mensaje."));
    } finally {
      setSending(false);
    }
  }

  async function decideApproval(id: string, decision: "approve" | "reject", editedText?: string) {
    setBusyApprovalId(id);
    setApprovalError(null);
    try {
      await fetchApi<unknown>(
        `/api/approvals/${id}/${decision}`,
        jsonRequest("POST", editedText ? { editedText } : {}),
      );
      setApprovals((current) => current.filter((item) => item.id !== id));
      notifyRefresh();
      void loadApprovals();
      void loadConversations(true);
    } catch (error) {
      setApprovalError(messageFrom(error, "No se pudo registrar la decisión."));
    } finally {
      setBusyApprovalId(null);
    }
  }

  async function patchConversation(patch: ConversationPatch) {
    if (!selectedId || patching) return;
    setPatching(true);
    setPatchError(null);
    try {
      const updated = await fetchApi<ConversationView>(
        `/api/conversations/${selectedId}`,
        jsonRequest("PATCH", patch),
      );
      setConversations((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setActiveConversation((current) => (current?.id === updated.id ? updated : current));
      notifyRefresh();
      void loadConversations(true);
    } catch (error) {
      setPatchError(messageFrom(error, "No se pudo actualizar la conversación."));
    } finally {
      setPatching(false);
    }
  }

  function toggleBulk(id: string) {
    setBulk((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function bulkPatch(patch: ConversationPatch) {
    if (!bulk.size || bulkBusy) return;
    setBulkBusy(true);
    setPatchError(null);
    const ids = [...bulk];
    const results = await Promise.allSettled(
      ids.map((id) => fetchApi<ConversationView>(`/api/conversations/${id}`, jsonRequest("PATCH", patch))),
    );
    const updated = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const byId = new Map(updated.map((u) => [u.id, u]));
    setConversations((current) => current.map((item) => byId.get(item.id) ?? item));
    setActiveConversation((current) => (current && byId.get(current.id)) || current);
    const failed = results.length - updated.length;
    if (failed) setPatchError(`${failed} de ${results.length} conversaciones no se pudieron actualizar.`);
    setBulk(new Set());
    setBulkBusy(false);
    notifyRefresh();
    void loadConversations(true);
  }

  async function handleNote(text: string): Promise<boolean> {
    const contactId = activeConversation?.contactId;
    if (!contactId) return false;
    setComposerError(null);
    try {
      await fetchApi<unknown>(`/api/contacts/${contactId}/notes`, jsonRequest("POST", { body: text }));
      setNotesVersion((value) => value + 1);
      return true;
    } catch (error) {
      setComposerError(messageFrom(error, "No se pudo guardar la nota."));
      return false;
    }
  }

  function selectConversation(id: string) {
    setSelectedId(id);
    setMobileStep("thread");
    window.history.replaceState(null, "", `/inbox?c=${id}`);
  }

  // Atajos tipo Linear: J/K navegan, E resuelve, R responde, / busca, ? ayuda.
  const shortcutState = useRef({
    filtered,
    selectedId,
    current: null as ConversationView | null,
    select: (_id: string) => {},
    patch: (_patch: ConversationPatch) => {},
  });
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const { filtered: list, selectedId: id, current: conv, select, patch } = shortcutState.current;
      const index = list.findIndex((item) => item.id === id);
      const key = event.key.toLowerCase();
      if (key === "j" || key === "arrowdown") {
        const next = list[Math.min(index + 1, list.length - 1)];
        if (next) select(next.id);
      } else if (key === "k" || key === "arrowup") {
        const prev = list[Math.max(index - 1, 0)];
        if (prev) select(prev.id);
      } else if (key === "e" && conv) {
        patch({ status: conv.status === "resolved" ? "open" : "resolved" });
      } else if (key === "r") {
        threadRef.current?.focusComposer();
      } else if (key === "/") {
        searchRef.current?.focus();
      } else if (key === "?") {
        setShowShortcuts((value) => !value);
      } else if (key === "escape") {
        setShowShortcuts(false);
      } else return;
      event.preventDefault();
    };
    const onOpen = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (id) shortcutState.current.select(id);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_CONVERSATION_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_CONVERSATION_EVENT, onOpen);
    };
  }, []);

  const current =
    (activeConversation?.id === selectedId ? activeConversation : null) ??
    conversations.find((item) => item.id === selectedId) ??
    null;
  shortcutState.current = {
    filtered,
    selectedId,
    current,
    select: selectConversation,
    patch: (patch) => void patchConversation(patch),
  };

  return (
    <AppShell fullBleed>
      <div
        className={clsx(
          "flex h-full min-h-0 xl:grid",
          detailsOpen ? "xl:grid-cols-[300px_minmax(0,1fr)_300px] 2xl:grid-cols-[340px_minmax(0,1fr)_340px]" : "xl:grid-cols-[300px_minmax(0,1fr)] 2xl:grid-cols-[340px_minmax(0,1fr)]",
        )}
      >
        <section
          aria-label="Lista de conversaciones"
          className={clsx(
            "min-h-0 w-full shrink-0 flex-col border-r border-border bg-surface-2/70 backdrop-blur xl:flex xl:w-auto",
            mobileStep === "list" ? "flex" : "hidden",
          )}
        >
          <div className="shrink-0 space-y-3 px-3 pb-3 pt-4">
            <div className="flex items-center justify-between px-1">
              <h2 className="font-display text-[1.0625rem] font-semibold tracking-[-0.03em] text-navy">Bandeja</h2>
              <span className="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted" title={streamMode === "live" ? "Conectado en tiempo real" : "Actualizando cada 5 segundos"}>
                <span className="relative flex size-2">
                  {streamMode === "live" ? <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-50" /> : null}
                  <span className={clsx("relative inline-flex size-2 rounded-full", streamMode === "live" ? "bg-accent" : "bg-muted")} />
                </span>
                {streamMode === "live" ? "En vivo" : "Sondeo 5 s"}
              </span>
            </div>

            <div className="relative">
              <Search size={15} strokeWidth={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
              <label htmlFor="buscar-conversaciones" className="sr-only">
                Buscar conversaciones
              </label>
              <input
                id="buscar-conversaciones"
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && event.currentTarget.blur()}
                placeholder="Buscar nombre, mensaje o etiqueta"
                className="input !min-h-9 bg-surface pl-9 pr-8"
              />
              <kbd className="kbd pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2">/</kbd>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex flex-1 rounded-[10px] bg-surface-3/80 p-0.5" role="tablist" aria-label="Estado">
                {STATUS_FILTERS.map((filter) => {
                  const active = statusFilter === filter.value;
                  return (
                    <button
                      key={filter.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatusFilter(filter.value)}
                      className={clsx(
                        "flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[0.6875rem] font-medium transition-all",
                        active ? "bg-surface text-navy shadow-[0_1px_3px_rgb(20_35_60/0.12)]" : "text-muted hover:text-text",
                      )}
                    >
                      {filter.value === "all" ? "Todas" : filter.label.replace(/a$/, "as").replace("Pendiente", "Pendientes")}
                      <span className={clsx("tabular font-mono text-[0.625rem]", active ? "text-accent" : "text-muted/70")}>{counts[filter.value]}</span>
                    </button>
                  );
                })}
              </div>
              <label htmlFor="filtro-canal" className="sr-only">
                Filtrar por canal
              </label>
              <div className="relative">
                <SlidersHorizontal size={13} strokeWidth={1.75} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                <select
                  id="filtro-canal"
                  value={channelFilter}
                  onChange={(event) => setChannelFilter(event.target.value as ChannelType | "all")}
                  className={clsx(
                    "h-8 w-[5.5rem] appearance-none rounded-[10px] border bg-surface pl-6 pr-1 text-[0.6875rem]",
                    channelFilter === "all" ? "border-border text-muted" : "border-accent/40 text-accent",
                  )}
                >
                  <option value="all">Canal</option>
                  {CHANNEL_OPTIONS.map((type) => (
                    <option key={type} value={type}>
                      {CHANNEL_META[type].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="filtro-intencion" className="sr-only">
                  Filtrar por intención
                </label>
                <select
                  id="filtro-intencion"
                  value={intentFilter}
                  onChange={(event) => setIntentFilter(event.target.value as IntentCategory | "all")}
                  className={clsx(
                    "h-8 w-full appearance-none rounded-[10px] border bg-surface px-2 text-[0.6875rem]",
                    intentFilter === "all" ? "border-border text-muted" : "border-accent/40 text-accent",
                  )}
                >
                  <option value="all">Intención</option>
                  {INTENT_OPTIONS.map((intent) => (
                    <option key={intent} value={intent}>
                      {INTENT_LABEL[intent]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="filtro-etiqueta" className="sr-only">
                  Filtrar por etiqueta
                </label>
                <select
                  id="filtro-etiqueta"
                  value={labelFilter}
                  onChange={(event) => setLabelFilter(event.target.value)}
                  className={clsx(
                    "h-8 w-full appearance-none rounded-[10px] border bg-surface px-2 text-[0.6875rem]",
                    labelFilter ? "border-accent/40 text-accent" : "border-border text-muted",
                  )}
                >
                  <option value="">Etiqueta</option>
                  {labelOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={intentFilter === "ventas"}
                title="Intención: ventas"
                onClick={() => setIntentFilter(intentFilter === "ventas" ? "all" : "ventas")}
                className={clsx(
                  "rounded-full border px-2 py-1 text-[0.6875rem] font-medium transition-colors",
                  intentFilter === "ventas"
                    ? "border-accent/40 bg-accent/10 text-accent"
                    : "border-border bg-surface text-muted hover:text-text",
                )}
              >
                Interesados en comprar
              </button>
              <button
                type="button"
                aria-pressed={labelFilter === "atencion-humana"}
                title="Etiqueta: atencion-humana"
                onClick={() => setLabelFilter(labelFilter === "atencion-humana" ? "" : "atencion-humana")}
                className={clsx(
                  "rounded-full border px-2 py-1 text-[0.6875rem] font-medium transition-colors",
                  labelFilter === "atencion-humana"
                    ? "border-warning/30 bg-warning/10 text-warning"
                    : "border-border bg-surface text-muted hover:text-text",
                )}
              >
                Pendientes de seguimiento
              </button>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="ml-auto inline-flex items-center gap-1 text-[0.6875rem] text-muted transition-colors hover:text-text"
                >
                  <X size={11} strokeWidth={2} aria-hidden="true" />
                  Limpiar
                </button>
              ) : null}
            </div>
          </div>

          {bulk.size ? (
            <div className="animate-rise mx-3 mb-2 flex flex-wrap items-center gap-1.5 rounded-xl bg-navy px-3 py-2 text-white shadow-lg">
              <span className="mr-auto text-[0.75rem] font-medium">{bulk.size} seleccionada{bulk.size === 1 ? "" : "s"}</span>
              <button type="button" disabled={bulkBusy} onClick={() => void bulkPatch({ status: "resolved" })} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[0.6875rem] hover:bg-white/20">
                <CheckCircle2 size={12} aria-hidden="true" /> Resolver
              </button>
              <button type="button" disabled={bulkBusy} onClick={() => void bulkPatch({ status: "pending" })} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[0.6875rem] hover:bg-white/20">
                <Clock3 size={12} aria-hidden="true" /> Pendiente
              </button>
              <button type="button" disabled={bulkBusy} onClick={() => void bulkPatch({ automationMode: "human" })} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[0.6875rem] hover:bg-white/20">
                <UserRound size={12} aria-hidden="true" /> Humano
              </button>
              <button type="button" onClick={() => setBulk(new Set(filtered.map((c) => c.id)))} className="rounded-md px-2 py-1 text-[0.6875rem] text-white/70 hover:text-white">
                Todas
              </button>
              <button type="button" aria-label="Cancelar selección" onClick={() => setBulk(new Set())} className="rounded-md p-1 text-white/70 hover:text-white">
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {listError ? (
            <div className="px-3">
              <ErrorBanner message={listError} onRetry={() => void loadConversations()} />
            </div>
          ) : null}

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
            {loadingList ? (
              <LoadingState label="Cargando conversaciones…" />
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={InboxIcon}
                title={hasActiveFilters ? "Sin conversaciones para este filtro" : "No hay conversaciones todavía"}
                description={hasActiveFilters ? "Prueba otra pestaña, canal, intención o búsqueda." : "Conecta un canal para empezar a recibir mensajes."}
                action={
                  hasActiveFilters ? (
                    <button type="button" onClick={clearFilters} className="btn-secondary">
                      Limpiar filtros
                    </button>
                  ) : (
                    <Link href="/integraciones" className="btn-secondary">
                      Conectar un canal
                    </Link>
                  )
                }
              />
            ) : (
              filtered.map((conversation) => {
                const checked = bulk.has(conversation.id);
                return (
                  <div key={conversation.id} className="group/row relative">
                    <ConversationItem
                      conversation={conversation}
                      active={conversation.id === selectedId}
                      labelColors={labelColors}
                      onSelect={bulk.size ? toggleBulk : selectConversation}
                    />
                    <label
                      className={clsx(
                        "absolute left-2 top-2 z-10 grid size-5 cursor-pointer place-items-center rounded-md border bg-surface shadow-sm transition",
                        checked || bulk.size ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-within:opacity-100",
                        checked ? "border-accent bg-accent text-white" : "border-border",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        onChange={() => toggleBulk(conversation.id)}
                        aria-label={`Seleccionar conversación con ${conversation.contactName}`}
                      />
                      {checked ? <CheckCircle2 size={13} strokeWidth={2.5} aria-hidden="true" /> : null}
                    </label>
                  </div>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowShortcuts(true)}
            className="hidden shrink-0 items-center gap-2 border-t border-border px-4 py-2.5 text-[0.6875rem] text-muted hover:text-text xl:flex"
          >
            <Keyboard size={13} strokeWidth={1.75} aria-hidden="true" />
            Atajos de teclado
            <kbd className="kbd ml-auto">?</kbd>
          </button>
        </section>

        <div className={clsx("min-h-0 min-w-0 flex-1 xl:flex", mobileStep === "thread" ? "flex" : "hidden")}>
          {selectedId && current ? (
            loadingThread && messages.length === 0 ? (
              <LoadingState label="Abriendo conversación…" />
            ) : (
              <Thread
                ref={threadRef}
                conversation={current}
                messages={messages}
                sending={sending}
                busy={patching}
                error={composerError ?? patchError}
                detailsOpen={detailsOpen}
                onSend={(text) => void handleSend(text)}
                onNote={handleNote}
                onPatch={(patch) => void patchConversation(patch)}
                onBack={() => setMobileStep("list")}
                onToggleDetails={() => {
                  setDetailsOpen((value) => !value);
                  setMobileStep((step) => (step === "panel" ? "thread" : "panel"));
                }}
              />
            )
          ) : (
            <EmptyState
              icon={ShieldCheck}
              title="Selecciona una conversación"
              description="Usa J y K para moverte entre conversaciones, o Ctrl K para buscar."
            />
          )}
        </div>

        <div
          className={clsx(
            "min-h-0 w-full min-w-0 overflow-hidden border-l border-border bg-surface-2/40",
            detailsOpen ? "xl:flex" : "xl:hidden",
            mobileStep === "panel" ? "flex" : "hidden",
          )}
        >
          <DetailsPanel
            key={`${current?.id ?? "none"}:${notesVersion}`}
            contact={contact}
            conversation={current}
            approvals={approvals}
            conversations={conversations}
            agents={agents}
            labels={labels}
            busy={patching}
            busyApprovalId={busyApprovalId}
            error={patchError ?? approvalError}
            onPatch={(patch) => void patchConversation(patch)}
            onApprove={(id, editedText) => void decideApproval(id, "approve", editedText)}
            onReject={(id) => void decideApproval(id, "reject")}
            onBack={() => setMobileStep("thread")}
            insight={current ? analyzeConversation(messages, { priority: current.priority, stage: contact?.lifecycleStage }) : null}
          />
        </div>
      </div>

      {showShortcuts ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Atajos de teclado">
          <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-navy/25 backdrop-blur-[2px]" onClick={() => setShowShortcuts(false)} />
          <div className="relative w-full max-w-sm animate-rise rounded-2xl border border-border bg-surface p-5 shadow-[0_24px_80px_-20px_rgb(20_35_60/0.45)]">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-navy">Atajos de teclado</h2>
              <button type="button" onClick={() => setShowShortcuts(false)} className="rounded-md p-1 text-muted hover:bg-surface-3" aria-label="Cerrar">
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <dl className="space-y-2.5 text-[0.8125rem]">
              {[
                ["Ctrl K", "Buscar o ir a cualquier sección"],
                ["J / K", "Siguiente / anterior conversación"],
                ["R", "Escribir respuesta"],
                ["E", "Resolver o reabrir"],
                ["/", "Buscar en la bandeja"],
                ["?", "Mostrar esta ayuda"],
              ].map(([keys, text]) => (
                <div key={keys} className="flex items-center justify-between gap-4">
                  <dt className="text-muted">{text}</dt>
                  <dd><kbd className="kbd">{keys}</kbd></dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
