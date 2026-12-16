"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import clsx from "clsx";
import {
  ArrowLeft,
  Bot,
  CheckCheck,
  CheckCircle2,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  RotateCcw,
  Send,
  Sparkles,
  StickyNote,
  Zap,
  UserRound,
} from "lucide-react";
import { CHANNEL_META, type ConversationView, type MessageView } from "@/lib/contracts";
import { ChannelIcon } from "../ChannelIcon";
import { Avatar, ErrorBanner } from "../ui";
import type { ConversationPatch } from "./ConversationControls";
import { SlaChip } from "./SlaChip";
import { STATUS_LABEL, clockTime, dayLabel } from "./format";
import { analyzeConversation, fillTemplate } from "@/lib/insights";
import { loadQuickReplies, type QuickReply } from "./quickReplies";
import { AiActions } from "./AiActions";

type Props = {
  conversation: ConversationView;
  messages: MessageView[];
  sending: boolean;
  busy: boolean;
  error: string | null;
  detailsOpen: boolean;
  onSend: (text: string) => void;
  onNote: (text: string) => Promise<boolean>;
  onPatch: (patch: ConversationPatch) => void;
  onBack: () => void;
  onToggleDetails: () => void;
};

export type ThreadHandle = { focusComposer: () => void };

const STATUS_DOT: Record<string, string> = { open: "bg-accent", pending: "bg-[#B54708]", resolved: "bg-muted" };

export const Thread = forwardRef<ThreadHandle, Props>(function Thread(
  { conversation, messages, sending, busy, error, detailsOpen, onSend, onNote, onPatch, onBack, onToggleDetails },
  ref,
) {
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [noteSaved, setNoteSaved] = useState(false);
  const [replies, setReplies] = useState<QuickReply[]>([]);
  const [slashIndex, setSlashIndex] = useState(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => setReplies(loadQuickReplies()), []);

  const firstName = conversation.contactName.replace(/\s*\(demo\)/i, "").split(" ")[0] ?? "";
  const vars = { nombre: firstName, agente: "tu asesor" };
  const insight = useMemo(
    () => analyzeConversation(messages, { priority: conversation.priority }),
    [messages, conversation.priority],
  );
  const slashQuery = mode === "reply" && /^\/\S*$/.test(draft) ? draft.slice(1).toLowerCase() : null;
  const slashMatches =
    slashQuery === null
      ? []
      : replies.filter((r) => r.shortcut.includes(slashQuery) || r.title.toLowerCase().includes(slashQuery)).slice(0, 6);

  function applyText(text: string) {
    setDraft(fillTemplate(text, vars));
    setSlashIndex(0);
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  useImperativeHandle(ref, () => ({ focusComposer: () => composerRef.current?.focus() }), []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, conversation.id]);

  useEffect(() => {
    setDraft("");
    setMode("reply");
  }, [conversation.id]);

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    if (mode === "note") {
      if (await onNote(text)) {
        setDraft("");
        setNoteSaved(true);
        window.setTimeout(() => setNoteSaved(false), 2500);
      }
      return;
    }
    onSend(text);
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (slashMatches.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setSlashIndex((i) => (i + step + slashMatches.length) % slashMatches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        applyText(slashMatches[Math.min(slashIndex, slashMatches.length - 1)].body);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
    if (event.key === "Escape") composerRef.current?.blur();
  }

  const resolved = conversation.status === "resolved";
  const automatic = conversation.automationMode === "automatic";
  let lastDay = "";

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={`Conversación con ${conversation.contactName}`}>
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border bg-surface/80 px-4 backdrop-blur-xl sm:px-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Volver a la lista de conversaciones"
          className="-ml-1 rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text xl:hidden"
        >
          <ArrowLeft size={19} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <Avatar name={conversation.contactName} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[0.9375rem] font-semibold tracking-[-0.02em] text-navy">{conversation.contactName}</p>
          <p className="flex items-center gap-1.5 whitespace-nowrap text-[0.6875rem] text-muted">
            <ChannelIcon channel={conversation.channel} size={11} />
            {CHANNEL_META[conversation.channel]?.label ?? conversation.channel}
            <span aria-hidden="true">·</span>
            <span className={clsx("size-1.5 rounded-full", STATUS_DOT[conversation.status])} aria-hidden="true" />
            {STATUS_LABEL[conversation.status]}
            {conversation.assigneeName ? (
              <span className="hidden truncate 2xl:inline">· {conversation.assigneeName}</span>
            ) : null}
          </p>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <span className="hidden 2xl:inline-flex"><SlaChip dueAt={conversation.slaDueAt} status={conversation.status} /></span>

          <div
            role="radiogroup"
            aria-label="Control de la conversación"
            className="hidden items-center rounded-[10px] border border-border bg-surface-2 p-0.5 sm:flex"
          >
            {(
              [
                { value: "automatic", label: "Auto", icon: Bot },
                { value: "human", label: "Humano", icon: UserRound },
              ] as const
            ).map((option) => {
              const active = conversation.automationMode === option.value;
              const Icon = option.icon;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  title={option.value === "automatic" ? "n8n/IA pueden proponer respuestas (con aprobación)" : "Solo el equipo responde; n8n queda bloqueado"}
                  onClick={() => !active && onPatch({ automationMode: option.value })}
                  className={clsx(
                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[0.75rem] font-medium transition-all disabled:opacity-50",
                    active
                      ? option.value === "automatic"
                        ? "bg-accent text-white shadow-[0_2px_8px_-2px_rgb(8_102_255/0.6)]"
                        : "bg-navy text-white shadow-[0_2px_8px_-2px_rgb(20_35_60/0.5)]"
                      : "text-muted hover:text-text",
                  )}
                >
                  <Icon size={13} strokeWidth={2} aria-hidden="true" />
                  {option.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => onPatch({ status: resolved ? "open" : "resolved" })}
            className={clsx(resolved ? "btn-secondary" : "btn-primary", "!min-h-8 !px-3 !text-[0.75rem]")}
            title={resolved ? "Reabrir (E)" : "Resolver (E)"}
          >
            {resolved ? <RotateCcw size={14} strokeWidth={2} aria-hidden="true" /> : <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />}
            <span className="hidden sm:inline">{resolved ? "Reabrir" : "Resolver"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleDetails}
            aria-label={detailsOpen ? "Ocultar ficha" : "Ver ficha y aprobaciones"}
            className="rounded-lg p-2 text-muted hover:bg-surface-3 hover:text-text"
          >
            {detailsOpen ? (
              <PanelRightClose size={18} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <PanelRightOpen size={18} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="max-w-xs text-center text-sm text-muted">
              Todavía no hay mensajes en esta conversación. Escribe el primero para empezar.
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl">
            {messages.map((message, index) => {
              const outbound = message.direction === "outbound";
              const bot = message.senderType === "bot";
              const day = dayLabel(message.createdAt);
              const showDay = day !== lastDay;
              lastDay = day;
              const previous = messages[index - 1];
              const grouped =
                !showDay &&
                previous &&
                previous.direction === message.direction &&
                previous.senderName === message.senderName &&
                new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() < 5 * 60_000;

              return (
                <div key={message.id}>
                  {showDay ? (
                    <div className="my-6 flex items-center gap-3" role="separator">
                      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-border" />
                      <span className="rounded-full border border-border bg-surface px-3 py-1 text-[0.6875rem] font-medium capitalize text-muted">
                        {day}
                      </span>
                      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-border" />
                    </div>
                  ) : null}

                  <div className={clsx("flex gap-2.5", outbound ? "justify-end" : "justify-start", grouped ? "mt-1" : "mt-4")}>
                    {!outbound ? (
                      <span className="w-8 shrink-0">{grouped ? null : <Avatar name={message.senderName} size={30} />}</span>
                    ) : null}
                    <div className={clsx("flex max-w-[80%] flex-col sm:max-w-[68%]", outbound ? "items-end" : "items-start")}>
                      {!grouped ? (
                        <p className="mb-1 flex items-center gap-1.5 px-1 text-[0.6875rem] text-muted">
                          {bot ? <Bot size={11} strokeWidth={2} className="text-accent" aria-hidden="true" /> : null}
                          <span className="font-medium text-text/80">{message.senderName}</span>
                          <time className="tabular font-mono">{clockTime(message.createdAt)}</time>
                        </p>
                      ) : null}
                      <div
                        className={clsx(
                          "px-4 py-2.5 text-[0.84rem] leading-relaxed",
                          outbound
                            ? "rounded-[18px] rounded-br-md bg-gradient-to-b from-accent to-accent-deep text-white shadow-[0_6px_18px_-10px_rgb(8_102_255/0.9)]"
                            : "rounded-[18px] rounded-bl-md border border-border bg-surface text-text shadow-[0_1px_2px_rgb(20_35_60/0.04)]",
                        )}
                      >
                        {message.text ? <p className="whitespace-pre-wrap break-words">{message.text}</p> : null}
                        {message.attachments.length > 0 ? (
                          <ul className="mt-2 space-y-1.5">
                            {message.attachments.map((attachment, attachmentIndex) => (
                              <li key={`${attachment.url}-${attachmentIndex}`}>
                                <a
                                  href={attachment.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className={clsx(
                                    "inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:underline",
                                    outbound ? "bg-white/15" : "bg-surface-3",
                                  )}
                                >
                                  <Paperclip size={13} strokeWidth={1.75} aria-hidden="true" />
                                  <span className="truncate">{attachment.name ?? "Adjunto"}</span>
                                </a>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                      {outbound && index === messages.length - 1 ? (
                        <p className="mt-1 flex items-center gap-1 px-1 text-[0.625rem] text-muted">
                          <CheckCheck size={12} strokeWidth={2} className="text-accent" aria-hidden="true" />
                          Enviado · {clockTime(message.createdAt)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="shrink-0 px-4 pb-4 sm:px-8">
        <div className="mx-auto max-w-3xl">
          {error ? <ErrorBanner message={error} /> : null}
          {mode === "reply" && messages.some((m) => m.direction === "inbound") ? (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-accent to-accent-deep px-2 py-1 text-[0.625rem] font-semibold uppercase tracking-wider text-white shadow-sm">
                <Sparkles size={11} aria-hidden="true" />
                Copiloto
              </span>
              <span className="rounded-full border border-border bg-surface px-2 py-1 text-[0.6875rem] text-navy">{insight.intentLabel}</span>
              <span className={clsx("rounded-full border px-2 py-1 text-[0.6875rem]", insight.sentiment === "negativo" ? "border-danger/30 bg-danger/5 text-danger" : "border-border bg-surface text-muted")}>
                {insight.sentiment === "positivo" ? "😊 Positivo" : insight.sentiment === "negativo" ? "Tono negativo" : "Tono neutral"}
              </span>
              {insight.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => applyText(s)}
                  title={fillTemplate(s, vars)}
                  className="max-w-[16rem] truncate rounded-full border border-accent/25 bg-accent/5 px-2.5 py-1 text-[0.6875rem] text-accent transition hover:border-accent/50 hover:bg-accent/10"
                >
                  {fillTemplate(s, vars)}
                </button>
              ))}
            </div>
          ) : null}
          {mode === "reply" ? (
            <AiActions
              conversationId={conversation.id}
              lastInboundText={[...messages].reverse().find((m) => m.direction === "inbound")?.text ?? null}
              contactName={conversation.contactName}
              onUseDraft={(t) => applyText(t)}
              onApplyTags={(tags) => onPatch({ labels: [...new Set([...conversation.labels, ...tags])] })}
            />
          ) : null}
          <div className="relative">
          {slashMatches.length ? (
            <div role="listbox" aria-label="Respuestas rápidas" className="animate-rise absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-xl border border-border bg-surface shadow-[0_18px_40px_-16px_rgb(20_35_60/0.35)]">
              <p className="flex items-center gap-1.5 border-b border-border px-3 py-2 text-[0.625rem] font-semibold uppercase tracking-wider text-muted">
                <Zap size={11} className="text-accent" aria-hidden="true" />
                Respuestas rápidas · ↑↓ y Enter
              </p>
              {slashMatches.map((r, i) => (
                <button
                  key={r.shortcut}
                  type="button"
                  role="option"
                  aria-selected={i === slashIndex}
                  onMouseEnter={() => setSlashIndex(i)}
                  onClick={() => applyText(r.body)}
                  className={clsx("flex w-full items-start gap-3 px-3 py-2 text-left", i === slashIndex ? "bg-accent/8 bg-[#EEF4FF]" : "")}
                >
                  <code className="mt-0.5 shrink-0 rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[0.6875rem] text-accent">/{r.shortcut}</code>
                  <span className="min-w-0">
                    <span className="block text-[0.75rem] font-medium text-navy">{r.title}</span>
                    <span className="block truncate text-[0.6875rem] text-muted">{fillTemplate(r.body, vars)}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          <form
            onSubmit={(event) => void submit(event)}
            className={clsx(
              "overflow-hidden rounded-2xl border bg-surface transition-all focus-within:shadow-[0_0_0_4px_rgb(8_102_255/0.1),0_12px_32px_-16px_rgb(20_35_60/0.3)]",
              mode === "note" ? "border-navy/25 bg-[#F5F7FB] focus-within:border-navy/40" : "border-border focus-within:border-accent/50",
            )}
          >
            <div className="flex items-center gap-1 border-b border-border/70 px-2 pt-1.5">
              {(
                [
                  { value: "reply", label: "Responder", icon: Send },
                  { value: "note", label: "Nota interna", icon: StickyNote },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => {
                      setMode(tab.value);
                      composerRef.current?.focus();
                    }}
                    className={clsx(
                      "relative inline-flex items-center gap-1.5 px-2.5 pb-2 pt-1 text-[0.75rem] font-medium transition-colors",
                      mode === tab.value ? "text-navy" : "text-muted hover:text-text",
                    )}
                  >
                    <Icon size={13} strokeWidth={2} aria-hidden="true" />
                    {tab.label}
                    {mode === tab.value ? (
                      <span className={clsx("absolute inset-x-2 -bottom-px h-0.5 rounded-full", tab.value === "note" ? "bg-navy" : "bg-accent")} />
                    ) : null}
                  </button>
                );
              })}
              {mode === "note" ? (
                <span className="ml-auto mr-2 inline-flex items-center gap-1 text-[0.6875rem] text-navy/70">
                  <Lock size={11} strokeWidth={2} aria-hidden="true" />
                  Solo visible para tu equipo
                </span>
              ) : !automatic ? (
                <span className="ml-auto mr-2 inline-flex items-center gap-1 text-[0.6875rem] text-muted">
                  <UserRound size={11} strokeWidth={2} aria-hidden="true" />
                  Modo humano: n8n en pausa
                </span>
              ) : null}
            </div>
            <label htmlFor="nexo-composer" className="sr-only">
              {mode === "note" ? "Escribe una nota interna" : "Escribe tu respuesta"}
            </label>
            <textarea
              id="nexo-composer"
              ref={composerRef}
              rows={2}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setSlashIndex(0);
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                mode === "note"
                  ? "Contexto para el equipo. Nunca se envía al cliente."
                  : `Responder a ${conversation.contactName.replace(/\s*\(demo\)/i, "")} por ${CHANNEL_META[conversation.channel]?.label ?? conversation.channel}…`
              }
              className="block max-h-48 min-h-[3.5rem] w-full resize-none bg-transparent px-4 py-3 text-[0.875rem] outline-none focus-visible:outline-none placeholder:text-muted/70"
            />
            <div className="flex items-center gap-3 px-3 pb-2.5">
              <span className="text-[0.6875rem] text-muted">
                <kbd className="kbd">Enter</kbd> {mode === "note" ? "guardar" : "enviar"} · <kbd className="kbd">Shift</kbd>+<kbd className="kbd">Enter</kbd> salto{mode === "reply" ? <> · <kbd className="kbd">/</kbd> respuestas rápidas</> : null}
              </span>
              {noteSaved ? <span className="text-[0.6875rem] font-medium text-navy">Nota guardada en la ficha</span> : null}
              <button
                type="submit"
                disabled={sending || draft.trim().length === 0}
                className={clsx(mode === "note" ? "btn-secondary" : "btn-primary", "ml-auto !min-h-8 !px-3 !text-[0.75rem]")}
              >
                {mode === "note" ? <StickyNote size={14} strokeWidth={2} aria-hidden="true" /> : <Send size={14} strokeWidth={2} aria-hidden="true" />}
                {mode === "note" ? "Guardar nota" : sending ? "Enviando…" : "Enviar"}
              </button>
            </div>
          </form>
          </div>
        </div>
      </div>
    </section>
  );
});
