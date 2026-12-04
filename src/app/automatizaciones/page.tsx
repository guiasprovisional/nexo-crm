"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, CircleDashed, KeyRound, LockKeyhole, Workflow } from "lucide-react";
import type { IntegrationView } from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { fetchApi } from "@/components/api";
import { Badge, EmptyState, ErrorBanner, LoadingState, PageHeader } from "@/components/ui";

type IntegrationResponse = {
  integrations: IntegrationView[];
  webhookSecretConfigured: boolean;
  apiTokenConfigured: boolean;
  n8nTokenConfigured: boolean;
};

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

const FLUJO = [
  {
    title: "Entrada",
    text: "Llega un mensaje por cualquiera de los canales configurados y se crea su conversación.",
  },
  {
    title: "Evento saliente",
    text: "Nexo registra un evento message.created con el modo de automatización de esa conversación.",
  },
  {
    title: "Entrega a n8n",
    text: "Si hay una URL de destino configurada, el evento se envía por HTTP con firma y deduplicación.",
  },
  {
    title: "Aprobación humana",
    text: "Toda respuesta propuesta vuelve a Nexo y necesita aprobación antes de enviarse al contacto.",
  },
];

export default function AutomatizacionesPage() {
  const [data, setData] = useState<IntegrationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchApi<IntegrationResponse>("/api/integrations");
      setData(result);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudo consultar el estado de las automatizaciones."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const n8n = data?.integrations.find((item) => item.key === "n8n") ?? null;

  const checks = [
    {
      label: "Webhook saliente",
      detail: n8n?.detail ?? "Sin datos del servidor.",
      ready: n8n?.state === "connected",
    },
    {
      label: "Firma del webhook",
      detail: data?.webhookSecretConfigured
        ? "La firma HMAC está configurada en el servidor."
        : "No hay secreto de firma configurado; configura OUTBOUND_WEBHOOK_SECRET.",
      ready: Boolean(data?.webhookSecretConfigured),
    },
    {
      label: "Token de n8n",
      detail: data?.n8nTokenConfigured
        ? "El token para autenticar las peticiones desde n8n está configurado."
        : "No hay token de n8n configurado; configura N8N_WEBHOOK_TOKEN.",
      ready: Boolean(data?.n8nTokenConfigured),
    },
    {
      label: "API REST",
      detail: data?.apiTokenConfigured
        ? "Hay un token de API configurado para accesos externos."
        : "No hay token de API configurado; configura API_ACCESS_TOKEN.",
      ready: Boolean(data?.apiTokenConfigured),
    },
  ];

  return (
    <AppShell>
      <PageHeader
        eyebrow="Motor"
        title="Automatizaciones"
        description="El flujo real entre tus canales, Nexo y n8n. El estado se lee del servidor; aquí no se definen reglas."
      >
        <Link href="/integraciones" className="btn-secondary">
          Ver integraciones
          <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden="true" />
        </Link>
      </PageHeader>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading ? <LoadingState label="Consultando automatizaciones…" /> : null}

      {!loading && (
        !data ? (
          <div className="surface">
            <EmptyState
              icon={Workflow}
              title="Sin estado disponible"
              description="No se pudo obtener el estado de las automatizaciones. Revisa la conexión e inténtalo de nuevo."
              action={<button type="button" onClick={() => void load()} className="btn-secondary">Reintentar</button>}
            />
          </div>
        ) : (
          <div className="space-y-8">
            <section aria-labelledby="estado-titulo">
              <h2 id="estado-titulo" className="mb-4 text-base font-semibold text-navy">
                Estado del webhook saliente
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {checks.map((check) => (
                  <div key={check.label} className="surface p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2">
                        {check.ready ? (
                          <CheckCircle2 size={16} strokeWidth={1.75} className="text-success" aria-hidden="true" />
                        ) : (
                          <CircleDashed size={16} strokeWidth={1.75} className="text-muted" aria-hidden="true" />
                        )}
                        <h3 className="text-[0.8125rem] font-semibold text-text">{check.label}</h3>
                      </div>
                      <Badge tone={check.ready ? "success" : "warning"}>
                        {check.ready ? "Configurado" : "Pendiente"}
                      </Badge>
                    </div>
                    <p className="mt-2 text-[0.75rem] leading-relaxed text-muted">{check.detail}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="surface p-5 sm:p-6" aria-labelledby="flujo-titulo">
              <h2 id="flujo-titulo" className="text-base font-semibold text-navy">
                Cómo funciona el flujo
              </h2>
              <ol className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {FLUJO.map((step, index) => (
                  <li key={step.title} className="border-t border-border pt-4">
                    <p className="eyebrow">Paso {index + 1}</p>
                    <h3 className="mt-2 text-[0.8125rem] font-semibold text-text">{step.title}</h3>
                    <p className="mt-1.5 text-[0.75rem] leading-relaxed text-muted">{step.text}</p>
                  </li>
                ))}
              </ol>
            </section>

            <section className="surface-2 flex flex-wrap items-start gap-3 p-4" aria-labelledby="modo-titulo">
              <LockKeyhole size={17} strokeWidth={1.75} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h2 id="modo-titulo" className="text-[0.8125rem] font-semibold text-text">
                  Modo humano por conversación
                </h2>
                <p className="mt-1 text-[0.75rem] leading-relaxed text-muted">
                  Desde la bandeja puedes poner una conversación en modo humano: en ese caso n8n y la IA no responden.
                  Las respuestas propuestas siempre requieren aprobación de una persona.
                </p>
              </div>
              <Link href="/inbox" className="btn-secondary">
                Ir a la bandeja
                <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </section>

            <p className="flex items-center gap-2 text-[0.75rem] text-muted">
              <KeyRound size={14} strokeWidth={1.75} aria-hidden="true" />
              Los secretos y tokens solo existen en el servidor; esta pantalla muestra únicamente si están configurados.
            </p>
          </div>
        )
      )}
    </AppShell>
  );
}
