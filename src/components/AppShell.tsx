"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import clsx from "clsx";
import {
  Activity,
  Bot,
  Columns3,
  KanbanSquare,
  Inbox,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Plug,
  Radio,
  Search,
  Settings2,
  ShieldCheck,
  Tags,
  UsersRound,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import type { StatsView } from "@/lib/contracts";
import { fetchApi, REFRESH_EVENT } from "./api";
import { CommandPalette, openCommandPalette } from "./CommandPalette";
import { AiAssistant } from "./AiAssistant";

type NavItem = { href: string; label: string; icon: LucideIcon };

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Operación",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/inbox", label: "Bandeja", icon: Inbox },
      { href: "/kanban", label: "Kanban", icon: KanbanSquare },
      { href: "/contactos", label: "Contactos", icon: UsersRound },
      { href: "/pipeline", label: "Pipeline", icon: Columns3 },
    ],
  },
  {
    title: "Configuración",
    items: [
      { href: "/asistente", label: "Asistente", icon: Bot },
      { href: "/equipos", label: "Equipos", icon: UsersRound },
      { href: "/etiquetas", label: "Etiquetas", icon: Tags },
      { href: "/automatizaciones", label: "Automatizaciones", icon: Workflow },
      { href: "/integraciones", label: "Integraciones", icon: Plug },
      { href: "/canales", label: "Canales", icon: Radio },
      { href: "/ajustes", label: "Ajustes", icon: Settings2 },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

type HealthStatus = { status: string; service: string; time: string };

export function AppShell({ children, fullBleed = false }: { children: ReactNode; fullBleed?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState<number | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthFailed, setHealthFailed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const current = ALL_ITEMS.find((item) => item.href === pathname);
  const title = current?.label ?? "Nexo";

  useEffect(() => setMenuOpen(false), [pathname]);

  useEffect(() => {
    let active = true;

    const loadStats = () => {
      void fetchApi<StatsView>("/api/stats")
        .then((stats) => {
          if (active) setPendingApprovals(stats.pendingApprovals);
        })
        .catch(() => {
          if (active) setPendingApprovals(null);
        });
    };

    const loadHealth = () => {
      void fetchApi<HealthStatus>("/api/health")
        .then((result) => {
          if (active) {
            setHealth(result);
            setHealthFailed(false);
          }
        })
        .catch(() => {
          if (active) setHealthFailed(true);
        });
    };

    const loadAll = () => {
      loadStats();
      loadHealth();
    };

    loadAll();
    const interval = window.setInterval(loadAll, 15_000);
    window.addEventListener(REFRESH_EVENT, loadAll);
    window.addEventListener("focus", loadAll);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener(REFRESH_EVENT, loadAll);
      window.removeEventListener("focus", loadAll);
    };
  }, []);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await fetchApi<{ loggedOut: boolean }>("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "No se pudo cerrar la sesión.");
      setLoggingOut(false);
    }
  }

  const healthy = health?.status === "ok" && health.service === "nexo";

  return (
    <div className="min-h-screen bg-bg text-text">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-accent-ink"
      >
        Saltar al contenido
      </a>

      {menuOpen ? (
        <button
          type="button"
          aria-label="Cerrar menú de navegación"
          onClick={() => setMenuOpen(false)}
          className="fixed inset-0 z-30 bg-navy/30 lg:hidden"
        />
      ) : null}

      <aside
        id="nexo-sidebar"
        aria-label="Navegación principal"
        className={clsx(
          "fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-border bg-surface/85 backdrop-blur-xl transition-transform duration-200 lg:translate-x-0",
          menuOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border px-4">
          <span
            className="relative grid size-8 shrink-0 place-items-center rounded-[10px] bg-navy text-accent-ink shadow-[0_6px_18px_-6px_rgb(8_102_255/0.7)] ring-1 ring-accent/40"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 18V6l12 12V6" /></svg>
            <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-accent ring-2 ring-surface" />
          </span>
          <div className="min-w-0">
            <p className="font-display text-[0.9375rem] font-semibold leading-none tracking-[-0.03em] text-navy">Nexo</p>
            <p className="eyebrow mt-1.5 !text-[0.5625rem]">CRM conversacional</p>
          </div>
          <button
            type="button"
            onClick={() => setMenuOpen(false)}
            aria-label="Cerrar menú"
            className="ml-auto rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text lg:hidden"
          >
            <X size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              <p className="eyebrow px-2.5 pb-1.5">{group.title}</p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = pathname === item.href;
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "relative flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[0.8125rem] transition-all duration-150",
                        active
                          ? "bg-gradient-to-r from-accent/10 to-accent/[0.02] font-medium text-accent before:absolute before:-left-2.5 before:top-1/2 before:h-5 before:w-[3px] before:-translate-y-1/2 before:rounded-r-full before:bg-accent before:shadow-[0_0_12px_rgb(8_102_255/0.8)]"
                          : "text-muted hover:translate-x-0.5 hover:bg-surface-3/80 hover:text-text",
                      )}
                    >
                      <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-border p-2.5">
          {logoutError ? <p className="px-2 pb-2 text-[0.6875rem] text-danger">{logoutError}</p> : null}
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[0.8125rem] text-muted transition-colors hover:bg-danger/5 hover:text-danger disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loggingOut ? (
              <Loader2 size={17} strokeWidth={1.75} className="animate-spin" aria-hidden="true" />
            ) : (
              <LogOut size={17} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/70 px-4 backdrop-blur-xl backdrop-saturate-150 sm:px-6">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="nexo-sidebar"
            aria-label={menuOpen ? "Cerrar menú de navegación" : "Abrir menú de navegación"}
            onClick={() => setMenuOpen((open) => !open)}
            className="rounded-lg border border-border bg-surface p-1.5 text-muted hover:text-text lg:hidden"
          >
            {menuOpen ? <X size={18} strokeWidth={1.75} aria-hidden="true" /> : <Menu size={18} strokeWidth={1.75} aria-hidden="true" />}
          </button>

          <div className="min-w-0">
            <p className="eyebrow hidden sm:block">Nexo / {title}</p>
            <h1 className="truncate font-display text-base font-semibold tracking-[-0.03em] text-navy sm:text-lg">{title}</h1>
          </div>

          <button
            type="button"
            onClick={openCommandPalette}
            className="group ml-auto hidden h-9 w-72 items-center gap-2.5 rounded-[10px] border border-border bg-surface-2/80 px-3 text-left text-[0.8125rem] text-muted transition-colors hover:border-accent/30 hover:bg-surface md:flex"
          >
            <Search size={15} strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">Buscar o ir a…</span>
            <kbd className="kbd">Ctrl K</kbd>
          </button>

          <div className="ml-auto flex items-center gap-2 sm:gap-4 md:ml-0">
            <div
              className="hidden items-center gap-2 text-xs text-muted sm:flex"
              title={health ? `Última verificación: ${new Date(health.time).toLocaleTimeString("es")}` : "Sin verificación"}
            >
              <Activity size={14} strokeWidth={1.75} aria-hidden="true" />
              <span
                className={clsx(
                  "size-2 rounded-full",
                  healthy && !healthFailed && "shadow-[0_0_0_3px_rgb(6_118_71/0.15)] animate-pulse",
                  healthFailed ? "bg-danger" : health === null ? "bg-warning" : healthy ? "bg-success" : "bg-danger",
                )}
                aria-hidden="true"
              />
              <span>
                {healthFailed
                  ? "Sin conexión con el sistema"
                  : health === null
                    ? "Verificando sistema"
                    : healthy
                      ? "Sistema activo"
                      : "Sistema degradado"}
              </span>
            </div>
            <Link
              href="/inbox"
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-muted hover:border-accent/30 hover:text-text"
              aria-label={`Aprobaciones pendientes: ${pendingApprovals ?? "sin datos"}`}
            >
              <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden sm:inline">Aprobaciones</span>
              <span
                className={clsx(
                  "tabular grid min-w-5 place-items-center rounded-full px-1 font-mono text-[0.6875rem] font-semibold",
                  pendingApprovals && pendingApprovals > 0 ? "bg-accent text-accent-ink" : "bg-surface-3 text-muted",
                )}
              >
                {pendingApprovals ?? "–"}
              </span>
            </Link>
          </div>
        </header>

        <main
          id="contenido"
          key={pathname}
          className={clsx(
            "animate-rise",
            fullBleed ? "h-[calc(100dvh-3.5rem)] overflow-hidden" : "mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
          )}
        >
          {children}
        </main>
        <CommandPalette nav={ALL_ITEMS} />
        <AiAssistant />
      </div>
    </div>
  );
}
