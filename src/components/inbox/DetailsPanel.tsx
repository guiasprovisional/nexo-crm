"use client";

import { ArrowLeft, AtSign, Phone, ShieldCheck, UserRound } from "lucide-react";
import type {
  AgentView,
  ApprovalView,
  ContactView,
  ConversationView,
  LabelView,
} from "@/lib/contracts";
import { Badge, EmptyState, ErrorBanner } from "../ui";
import { InternalNotes } from "../InternalNotes";
import { ApprovalCard } from "./ApprovalCard";
import { ConversationControls, type ConversationPatch } from "./ConversationControls";

type Props = {
  contact: ContactView | null;
  conversation: ConversationView | null;
  approvals: ApprovalView[];
  conversations: ConversationView[];
  agents: AgentView[];
  labels: LabelView[];
  busy: boolean;
  busyApprovalId: string | null;
  error: string | null;
  onPatch: (patch: ConversationPatch) => void;
  onApprove: (id: string, editedText?: string) => void;
  onReject: (id: string) => void;
  onBack: () => void;
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function DetailsPanel({
  contact,
  conversation,
  approvals,
  conversations,
  agents,
  labels,
  busy,
  busyApprovalId,
  error,
  onPatch,
  onApprove,
  onReject,
  onBack,
}: Props) {
  const nameById = new Map(conversations.map((item) => [item.id, item.contactName]));
  const sorted = [...approvals].sort((a, b) => {
    if (a.conversationId === conversation?.id) return -1;
    if (b.conversationId === conversation?.id) return 1;
    return 0;
  });

  return (
    <aside
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface xl:w-[340px] xl:flex-none"
      aria-label="Gestión, ficha y aprobaciones"
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
        <button
          type="button"
          onClick={onBack}
          aria-label="Volver al hilo de mensajes"
          className="-ml-1 rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text xl:hidden"
        >
          <ArrowLeft size={19} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <h2 className="text-sm font-semibold text-navy">Detalles</h2>
        <span className="tabular ml-auto text-[0.6875rem] text-muted">{approvals.length} pendientes</span>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5">
        {error ? <ErrorBanner message={error} /> : null}

        {conversation ? (
          <ConversationControls
            conversation={conversation}
            agents={agents}
            labels={labels}
            busy={busy}
            onPatch={onPatch}
          />
        ) : null}

        <section aria-labelledby="ficha-contacto">
          <h3 id="ficha-contacto" className="eyebrow mb-3">
            Contacto
          </h3>
          {contact ? (
            <div className="surface-2 p-4">
              <div className="flex items-center gap-3">
                <span
                  className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-3 font-display text-xs font-semibold text-muted"
                  aria-hidden="true"
                >
                  {initials(contact.displayName)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-text">{contact.displayName}</p>
                  <div className="mt-1">
                    <Badge>{contact.lifecycleStage}</Badge>
                  </div>
                </div>
              </div>
              <dl className="mt-3 space-y-1.5 text-[0.75rem]">
                <div className="flex items-center gap-2 text-muted">
                  <AtSign size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                  <dt className="sr-only">Correo</dt>
                  <dd className="truncate font-mono text-text">{contact.email ?? "Sin correo"}</dd>
                </div>
                <div className="flex items-center gap-2 text-muted">
                  <Phone size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                  <dt className="sr-only">Teléfono</dt>
                  <dd className="truncate font-mono text-text">{contact.phone ?? "Sin teléfono"}</dd>
                </div>
                <div className="flex items-center gap-2 text-muted">
                  <UserRound size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                  <dt className="sr-only">Conversaciones</dt>
                  <dd className="tabular text-text">{contact.conversationCount} conversaciones</dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="text-sm text-muted">Selecciona una conversación para ver la ficha del contacto.</p>
          )}
        </section>

        {contact ? <InternalNotes contactId={contact.id} /> : null}

        <section aria-labelledby="bandeja-aprobaciones">
          <h3 id="bandeja-aprobaciones" className="eyebrow mb-3">
            Bandeja de aprobaciones
          </h3>
          {approvals.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="Todo al día"
              description="No hay respuestas esperando aprobación. Las propuestas de la IA aparecerán aquí."
            />
          ) : (
            <div className="space-y-3">
              {sorted.map((approval) => (
                <ApprovalCard
                  key={approval.id}
                  approval={approval}
                  conversationName={nameById.get(approval.conversationId) ?? "Conversación"}
                  isCurrent={approval.conversationId === conversation?.id}
                  busy={busyApprovalId === approval.id}
                  onApprove={onApprove}
                  onReject={onReject}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
