"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  Plug,
  Webhook,
} from "lucide-react";
import type { IntegrationView } from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { fetchApi } from "@/components/api";
import { Badge, EmptyState, ErrorBanner, LoadingState, PageHeader, type Tone } from "@/components/ui";
import { ApiKeys } from "./ApiKeys";

type IntegrationResponse = { integrations: IntegrationView[] };

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

const STATE: Record<IntegrationView["state"], { label: string; tone: Tone; icon: typeof CheckCircle2; help: string }> = {
  connected: {
    label: "Conectado",
    tone: "success",
    icon: CheckCircle2,
    help: "Configuración completa. Puedes usarla desde el inbox.",
  },
  pending: {
    label: "Pendiente",
    tone: "warning",
    icon: CircleDashed,
    help: "Faltan datos de configuración en Canales o en el servidor.",
  },
  soon: {
    label: "Próximamente",
    tone: "neutral",
    icon: Clock3,
    help: "Disponible en una siguiente fase del producto.",
  },
  error: {
    label: "Error",
    tone: "danger",
    icon: CircleAlert,
    help: "La configuración existe pero no pasa las verificaciones. Revisa el servidor.",
  },
};

function destinationFor(key: string): { href: string; label: string } | null {
  if (["telegram", "whatsapp", "instagram", "web"].includes(key)) {
    return { href: "/canales", label: "Configurar canal" };
  }
  if (key === "n8n") return { href: "/automatizaciones", label: "Ver automatizaciones" };
  if (key === "api") return { href: "#claves-api", label: "Gestionar claves de API" };
  return null;
}

export default function IntegracionesPage() {
  const [integrations, setIntegrations] = useState<IntegrationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchApi<IntegrationResponse>("/api/integrations");
      setIntegrations(Array.isArray(result.integrations) ? result.integrations : []);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudo cargar el estado de las integraciones."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connected = integrations.filter((item) => item.state === "connected").length;

  return (
    <AppShell>
      <PageHeader
        eyebrow="Conexiones"
        title="Integraciones"
        description="Estado real de cada conexión, calculado en el servidor. Nunca mostramos tokens ni secretos guardados."
      >
        <Badge tone="success" className="!px-3 !py-1.5 !text-xs">
          <span className="size-2 rounded-full bg-current" aria-hidden="true" />
          <span className="tabular">{connected} conectadas</span>
        </Badge>
      </PageHeader>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading ? <LoadingState label="Cargando integraciones…" /> : null}

      {!loading && (
        integrations.length === 0 ? (
          <div className="surface">
            <EmptyState
              icon={Plug}
              title="No hay integraciones que mostrar"
              description="El servidor no devolvió integraciones. Revisa la conexión e inténtalo de nuevo."
              action={<button type="button" onClick={() => void load()} className="btn-secondary">Reintentar</button>}
            />
          </div>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {integrations.map((item) => {
              const view = STATE[item.state];
              const destination = destinationFor(item.key);
              return (
                <li key={item.key} className="surface flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-navy">{item.label}</h2>
                      <p className="mt-0.5 font-mono text-[0.625rem] uppercase text-muted">{item.key}</p>
                    </div>
                    <Badge tone={view.tone} className="shrink-0 !px-2 !py-1 !text-[0.625rem]">
                      <view.icon size={11} strokeWidth={1.75} aria-hidden="true" />
                      {view.label}
                    </Badge>
                  </div>

                  <p className="mt-4 text-[0.8125rem] leading-relaxed text-muted">{item.detail}</p>
                  <p className="mt-3 text-[0.75rem] leading-relaxed text-text/80">{view.help}</p>

                  {item.webhookUrl ? (
                    <div className="mt-4 rounded-lg border border-border bg-surface-2 px-3 py-2">
                      <p className="flex items-center gap-1.5 font-mono text-[0.625rem] uppercase text-muted">
                        <Webhook size={11} strokeWidth={1.75} aria-hidden="true" />
                        URL del webhook
                      </p>
                      <code className="mt-1 block break-all font-mono text-[0.6875rem] text-text">
                        {item.webhookUrl}
                      </code>
                    </div>
                  ) : null}

                  {destination ? (
                    <Link
                      href={destination.href}
                      className="mt-4 inline-flex items-center gap-1 self-start text-xs font-medium text-accent hover:underline"
                    >
                      {destination.label}
                      <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )
      )}

      <ApiKeys />
    </AppShell>
  );
}
