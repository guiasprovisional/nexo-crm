"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import clsx from "clsx";
import { Bot, Loader2, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { fetchApi, jsonRequest } from "./api";

type ChatMessage = { role: "user" | "assistant"; content: string; isError?: boolean };

const INITIAL_MESSAGE: ChatMessage = {
  role: "assistant",
  content:
    "Hola, soy Nexo Copilot. Puedo ayudarte con el estado de tus conversaciones, resumir la operación del día y revisar aprobaciones pendientes. Escríbeme lo que necesitas.",
};

const QUICK_PROMPTS = [
  "¿Qué conversaciones están abiertas?",
  "Resume la operación de hoy",
  "¿Hay aprobaciones pendientes?",
];

export function AiAssistant() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_MESSAGE]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const hasUserMessages = messages.some((m) => m.role === "user");

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  function resizeInput() {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || loading) return;

    const userMessage: ChatMessage = { role: "user", content };
    const history = [...messages, userMessage]
      .filter((m) => !m.isError)
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    requestAnimationFrame(resizeInput);
    setLoading(true);

    try {
      const result = await fetchApi<{ reply: string; model: string }>(
        "/api/ai/chat",
        jsonRequest("POST", { messages: history }),
      );
      setMessages((prev) => [...prev, { role: "assistant", content: result.reply }]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo obtener respuesta del asistente.";
      setMessages((prev) => [...prev, { role: "assistant", content: message, isError: true }]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(input);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send(input);
    }
  }

  function handleClear() {
    setMessages([INITIAL_MESSAGE]);
    setInput("");
    requestAnimationFrame(resizeInput);
    inputRef.current?.focus();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="Abrir Nexo Copilot"
        aria-expanded={open}
        className="fixed bottom-5 right-5 z-50 grid size-12 place-items-center rounded-full bg-accent text-white shadow-lg transition hover:bg-accent-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2"
      >
        <Sparkles size={20} strokeWidth={2} aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Nexo Copilot"
          className="animate-rise fixed bottom-[5.5rem] right-5 z-50 flex h-[min(34rem,calc(100dvh-8rem))] w-[min(24rem,calc(100vw-2.5rem))] flex-col rounded-2xl border border-border bg-surface shadow-[0_24px_60px_-16px_rgb(20_35_60/0.45)]"
        >
          <header className="flex shrink-0 items-center gap-2.5 border-b border-border px-4 py-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/10 text-accent" aria-hidden="true">
              <Bot size={17} strokeWidth={2} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-[0.9375rem] font-semibold leading-tight tracking-[-0.02em] text-navy">Nexo Copilot</p>
              <p className="truncate text-[0.6875rem] text-muted">Asistente IA con contexto de tu CRM</p>
            </div>
            {messages.length > 1 ? (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Limpiar conversación"
                title="Limpiar conversación"
                className="rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text"
              >
                <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Cerrar Nexo Copilot"
              className="rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text"
            >
              <X size={17} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4">
            <div className="space-y-2.5">
              {messages.map((message, index) => (
                <div
                  key={index}
                  className={clsx("flex", message.role === "user" ? "justify-end" : "justify-start")}
                >
                  <div
                    className={clsx(
                      "max-w-[85%] whitespace-pre-wrap break-words px-3.5 py-2.5 text-[0.8125rem] leading-relaxed",
                      message.role === "user"
                        ? "rounded-[16px] rounded-br-md bg-accent text-white"
                        : message.isError
                          ? "rounded-[16px] rounded-bl-md border border-danger/40 bg-danger/5 text-danger"
                          : "rounded-[16px] rounded-bl-md bg-surface-3 text-text",
                    )}
                  >
                    {message.content}
                  </div>
                </div>
              ))}

              {loading ? (
                <div className="flex justify-start">
                  <div className="flex items-center gap-2 rounded-[16px] rounded-bl-md bg-surface-3 px-3.5 py-2.5 text-[0.8125rem] text-muted">
                    <Loader2 size={14} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                    Escribiendo…
                  </div>
                </div>
              ) : null}
            </div>

            {!hasUserMessages ? (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void send(prompt)}
                    disabled={loading}
                    className="rounded-full border border-accent/25 bg-accent/5 px-2.5 py-1 text-[0.75rem] text-accent transition hover:border-accent/50 hover:bg-accent/10 disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            ) : null}

            <div ref={scrollRef} />
          </div>

          <form onSubmit={handleSubmit} className="shrink-0 border-t border-border p-3">
            <label htmlFor="nexo-copilot-input" className="sr-only">
              Escribe tu mensaje para Nexo Copilot
            </label>
            <div className="flex items-end gap-2">
              <textarea
                id="nexo-copilot-input"
                ref={inputRef}
                rows={1}
                autoFocus
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  resizeInput();
                }}
                onKeyDown={handleKeyDown}
                placeholder="Pregunta por conversaciones, aprobaciones…"
                className="max-h-[7.5rem] min-h-10 flex-1 resize-none rounded-xl border border-border bg-surface-2 px-3 py-2 text-[0.8125rem] outline-none placeholder:text-muted/70 focus:border-accent/50 focus:bg-surface"
              />
              <button
                type="submit"
                disabled={loading || input.trim().length === 0}
                aria-label="Enviar mensaje"
                className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-white transition hover:bg-accent-deep disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loading ? (
                  <Loader2 size={16} strokeWidth={2} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Send size={16} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </div>
            <p className="mt-2 px-1 text-[0.625rem] text-muted">
              <kbd className="kbd">Enter</kbd> enviar · <kbd className="kbd">Shift</kbd>+<kbd className="kbd">Enter</kbd> salto de línea
            </p>
          </form>
        </div>
      ) : null}
    </>
  );
}
