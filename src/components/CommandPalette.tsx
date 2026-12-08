"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { CornerDownLeft, MessageSquare, Search, UserRound, type LucideIcon } from "lucide-react";
import type { ContactView, ConversationView } from "@/lib/contracts";
import { fetchApi } from "./api";

export type PaletteNavItem = { href: string; label: string; icon: LucideIcon; hint?: string };

type Item = {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: LucideIcon;
  run: () => void;
};

export const OPEN_PALETTE_EVENT = "nexo:palette";
export const OPEN_CONVERSATION_EVENT = "nexo:open-conversation";

export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

/** Paleta ⌘K: navegación y búsqueda de conversaciones y contactos reales. */
export function CommandPalette({ nav }: { nav: PaletteNavItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [conversations, setConversations] = useState<ConversationView[]>([]);
  const [contacts, setContacts] = useState<ContactView[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    requestAnimationFrame(() => inputRef.current?.focus());
    void fetchApi<ConversationView[]>("/api/conversations?limit=200").then(setConversations).catch(() => {});
    void fetchApi<ContactView[] | { items: ContactView[] }>("/api/contacts")
      .then((data) => setContacts(Array.isArray(data) ? data : (data.items ?? [])))
      .catch(() => {});
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const needle = query.trim().toLocaleLowerCase("es");
    const match = (...values: (string | null | undefined)[]) =>
      !needle || values.some((value) => value?.toLocaleLowerCase("es").includes(needle));
    const go = (href: string) => () => {
      setOpen(false);
      router.push(href);
    };

    const pages = nav
      .filter((item) => match(item.label, item.hint))
      .map((item) => ({ id: `nav:${item.href}`, group: "Ir a", label: item.label, detail: item.hint, icon: item.icon, run: go(item.href) }));
    const convs = conversations
      .filter((item) => needle && match(item.contactName, item.lastMessage, item.channel, ...item.labels))
      .slice(0, 6)
      .map((item) => ({
        id: `conv:${item.id}`,
        group: "Conversaciones",
        label: item.contactName,
        detail: item.lastMessage,
        icon: MessageSquare,
        run: () => {
          setOpen(false);
          if (window.location.pathname === "/inbox") {
            window.dispatchEvent(new CustomEvent(OPEN_CONVERSATION_EVENT, { detail: item.id }));
          } else router.push(`/inbox?c=${item.id}`);
        },
      }));
    const people = contacts
      .filter((item) => needle && match(item.displayName, item.email, item.phone))
      .slice(0, 5)
      .map((item) => ({
        id: `contact:${item.id}`,
        group: "Contactos",
        label: item.displayName,
        detail: item.email ?? item.phone ?? undefined,
        icon: UserRound,
        run: go(`/contactos?id=${item.id}`),
      }));
    return [...convs, ...people, ...pages];
  }, [query, nav, conversations, contacts, router]);

  useEffect(() => setCursor(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  if (!open) return null;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") setOpen(false);
    else if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor((value) => Math.min(value + 1, items.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      items[cursor]?.run();
    }
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Paleta de comandos">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-navy/25 backdrop-blur-[2px]" onClick={() => setOpen(false)} />
      <div className="relative w-full max-w-xl animate-rise overflow-hidden rounded-2xl border border-border bg-surface/95 shadow-[0_24px_80px_-20px_rgb(20_35_60/0.45)] backdrop-blur-xl">
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search size={17} strokeWidth={1.75} className="text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Busca conversaciones, contactos o ve a una sección…"
            className="h-14 flex-1 bg-transparent text-[0.9375rem] outline-none focus-visible:outline-none placeholder:text-muted/70"
            aria-label="Buscar"
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-muted">Sin resultados para “{query}”.</p>
          ) : (
            items.map((item, index) => {
              const header = item.group !== lastGroup ? item.group : null;
              lastGroup = item.group;
              const Icon = item.icon;
              return (
                <div key={item.id}>
                  {header ? <p className="eyebrow px-3 pb-1 pt-3">{header}</p> : null}
                  <button
                    type="button"
                    data-index={index}
                    onMouseMove={() => setCursor(index)}
                    onClick={item.run}
                    className={clsx(
                      "flex w-full items-center gap-3 rounded-[10px] px-3 py-2.5 text-left",
                      index === cursor ? "bg-accent/8 text-text" : "text-text",
                    )}
                  >
                    <span className={clsx("grid size-7 shrink-0 place-items-center rounded-lg", index === cursor ? "bg-accent text-white" : "bg-surface-3 text-muted")}>
                      <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.8125rem] font-medium">{item.label}</span>
                      {item.detail ? <span className="block truncate text-[0.75rem] text-muted">{item.detail}</span> : null}
                    </span>
                    {index === cursor ? <CornerDownLeft size={14} className="text-accent" aria-hidden="true" /> : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="flex items-center gap-4 border-t border-border bg-surface-2 px-4 py-2.5 text-[0.6875rem] text-muted">
          <span><kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> navegar</span>
          <span><kbd className="kbd">↵</kbd> abrir</span>
          <span className="ml-auto"><kbd className="kbd">Ctrl</kbd> <kbd className="kbd">K</kbd> abrir/cerrar</span>
        </div>
      </div>
    </div>
  );
}
