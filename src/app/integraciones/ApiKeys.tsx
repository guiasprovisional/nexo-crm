"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { fetchApi, jsonRequest } from "@/components/api";
import { Badge, EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui";

type ApiKey = {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

const formatDate = (value: string) =>
  new Date(value).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });

const messageFrom = (error: unknown) => (error instanceof Error ? error.message : "No se pudo completar la solicitud.");

export function ApiKeys() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [origin, setOrigin] = useState("");

  const load = useCallback(async () => {
    try {
      setKeys(await fetchApi<ApiKey[]>("/api/api-keys"));
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void load();
  }, [load]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await fetchApi<{ key: string }>("/api/api-keys", jsonRequest("POST", { name }));
      setNewKey(created.key);
      setCopied(false);
      setName("");
      await load();
    } catch (createError) {
      setError(messageFrom(createError));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    try {
      await fetchApi(`/api/api-keys/${id}`, { method: "DELETE" });
      await load();
    } catch (revokeError) {
      setError(messageFrom(revokeError));
    } finally {
      setRevoking(null);
      setBusy(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError("No se pudo copiar. Selecciona la clave y cópiala a mano.");
    }
  }

  return (
    <section id="claves-api" aria-labelledby="titulo-claves" className="surface mt-8 p-5">
      <h2 id="titulo-claves" className="text-sm font-semibold text-navy">
        Claves de API
      </h2>
      <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted">
        Para integraciones externas como n8n o Meta Muse. Cada clave tiene permisos de administrador (incluido aprobar y
        enviar respuestas): trátala como una contraseña.
      </p>
      <p className="mt-2 break-all font-mono text-[0.6875rem] text-text">
        URL base: {origin} · Cabecera: Authorization: Bearer nexo_…
      </p>

      {error ? (
        <div className="mt-4">
          <ErrorBanner message={error} onRetry={() => void load()} />
        </div>
      ) : null}

      <form onSubmit={(event) => void create(event)} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Nombre, por ejemplo n8n producción"
          aria-label="Nombre de la clave"
          maxLength={60}
          required
        />
        <button type="submit" disabled={busy || !name.trim()} className="btn-primary shrink-0">
          Crear clave
        </button>
      </form>

      {newKey ? (
        <div className="mt-4 rounded-lg border border-border bg-surface-2 p-3" role="status">
          <p className="text-[0.75rem] font-medium text-text">Copia la clave ahora: no volverá a mostrarse.</p>
          <code className="mt-2 block break-all font-mono text-[0.75rem] text-text">{newKey}</code>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => void copy(newKey)} className="btn-secondary">
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copied ? "Copiada" : "Copiar"}
            </button>
            <button type="button" onClick={() => setNewKey(null)} className="btn-secondary">
              Listo
            </button>
          </div>
        </div>
      ) : null}

      {loading ? <LoadingState label="Cargando claves…" /> : null}
      {!loading && !error && keys.length === 0 ? (
        <EmptyState icon={KeyRound} title="Sin claves" description="Crea una para conectar una integración." />
      ) : null}
      {keys.length > 0 ? (
        <ul className="mt-4 divide-y divide-border">
          {keys.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="break-all text-[0.8125rem] font-medium text-text">{item.name}</p>
                <p className="text-[0.75rem] text-muted">
                  Creada: {formatDate(item.createdAt)} · Último uso:{" "}
                  {item.lastUsedAt ? formatDate(item.lastUsedAt) : "Nunca"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={item.revokedAt ? "neutral" : "success"}>{item.revokedAt ? "Revocada" : "Activa"}</Badge>
                {item.revokedAt ? null : (
                  <button type="button" onClick={() => setRevoking(item)} className="btn-secondary">
                    Revocar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {revoking ? (
        <Modal
          title="Revocar clave"
          description={`La integración que use «${revoking.name}» dejará de funcionar de inmediato. No se puede deshacer.`}
          onClose={() => setRevoking(null)}
        >
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRevoking(null)} disabled={busy} className="btn-secondary">
              Cancelar
            </button>
            <button type="button" onClick={() => void revoke(revoking.id)} disabled={busy} className="btn-danger">
              Revocar
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
