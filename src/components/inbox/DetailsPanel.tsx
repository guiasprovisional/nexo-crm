"use client";

import Link from "next/link";
import clsx from "clsx";
import { ArrowLeft, ArrowUpRight, AtSign, Building2, Phone, ShieldCheck } from "lucide-react";
import type {
  AgentView,
  ApprovalView,
  ContactView,
  ConversationView,
  LabelView,
} from "@/lib/contracts";
import { Avatar, ErrorBanner } from "../ui";
import { ChannelIcon } from "../ChannelIcon";
import { STATUS_LABEL, shortTime } from "./format";
import { InternalNotes } from "../InternalNotes";
import { ApprovalCard } from "./ApprovalCard";
import { InsightCard } from "./InsightCard";
import type { Insight } from "@/lib/insights";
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
  insight?: Insight | null;
};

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
  insight,
}: Props) {
  const nameById = new Map(conversations.map((item) => [item.id, item.contactName]));
  const sorted = [...approvals].sort((a, b) => {
    if (a.conversationId === conversation?.id) return -1;
    if (b.conversationId === conversation?.id) return 1;
    return 0;
  });

  const history = contact ? conversations.filter((item) => item.contactId === contact.id) : [];
  const company = contact ? String(contact.attributes?.empresa ?? contact.attributes?.company ?? "") : "";
  const extraAttributes = contact
    ? Object.entries(contact.attributes ?? {}).filter(([key]) => !["empresa", "company"].includes(key))
    : [];
  const STAGE: Record<string, string> = { lead: "Lead", customer: "Cliente", subscriber: "Suscriptor", opportunity: "Oportunidad" };

  return (
    <aside className="flex min-h-0 w-full flex-1 flex-col" aria-label="Ficha, gestión y aprobaciones">
      <div className="flex h-11 shrink-0 items-center gap-2 px-4 xl:hidden">
        <button
          type="button"
          onClick={onBack}
          aria-label="Volver al hilo de mensajes"
          className="-ml-1 rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text"
        >
          <ArrowLeft size={19} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <h2 className="text-sm font-semibold text-navy">Detalles</h2>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-6 pt-5">
        {error ? <ErrorBanner message={error} /> : null}

        {contact ? (
          <section aria-label="Ficha del contacto" className="relative overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="h-14 bg-[radial-gradient(120%_120%_at_0%_0%,rgb(8_102_255/0.18),transparent_60%),linear-gradient(135deg,#14233C,#0052CC)]" />
            <div className="-mt-7 px-4 pb-4">
              <div className="rounded-full bg-surface p-1 w-fit shadow-sm">
                <Avatar name={contact.displayName} size={48} />
              </div>
              <div className="mt-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-display text-[0.9375rem] font-semibold tracking-[-0.02em] text-navy">{contact.displayName}</p>
                  {company ? (
                    <p className="mt-0.5 flex items-center gap-1 truncate text-[0.75rem] text-muted">
                      <Building2 size={12} strokeWidth={1.75} aria-hidden="true" />
                      {company}
                    </p>
                  ) : null}
                </div>
                <span className="shrink-0 rounded-full bg-accent/[0.08] px-2 py-0.5 text-[0.6875rem] font-medium text-accent-deep">
                  {STAGE[contact.lifecycleStage] ?? contact.lifecycleStage}
                </span>
              </div>
              <dl className="mt-3 space-y-1.5 text-[0.75rem]">
                <div className="flex items-center gap-2 text-muted">
                  <AtSign size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                  <dt className="sr-only">Correo</dt>
                  <dd className="truncate text-text">{contact.email ?? "Sin correo"}</dd>
                </div>
                <div className="flex items-center gap-2 text-muted">
                  <Phone size={13} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
                  <dt className="sr-only">Teléfono</dt>
                  <dd className="tabular truncate font-mono text-text">{contact.phone ?? "Sin teléfono"}</dd>
                </div>
              </dl>
              {extraAttributes.length > 0 ? (
                <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3">
                  {extraAttributes.slice(0, 4).map(([key, value]) => (
                    <div key={key} className="min-w-0 rounded-lg bg-surface-2 px-2.5 py-1.5">
                      <dt className="truncate text-[0.625rem] uppercase tracking-wider text-muted">{key}</dt>
                      <dd className="truncate text-[0.75rem] text-text">{String(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              <Link
                href={`/contactos?id=${contact.id}`}
                className="mt-3 inline-flex items-center gap-1 text-[0.75rem] font-medium text-accent hover:underline"
              >
                Abrir ficha completa
                <ArrowUpRight size={12} strokeWidth={2} aria-hidden="true" />
              </Link>
            </div>
          </section>
        ) : (
          <p className="text-sm text-muted">Selecciona una conversación para ver la ficha del contacto.</p>
        )}

        {conversation && insight ? <InsightCard insight={insight} /> : null}

        {conversation ? (
          <ConversationControls conversation={conversation} agents={agents} labels={labels} busy={busy} onPatch={onPatch} />
        ) : null}

        {history.length > 0 ? (
          <section aria-labelledby="historial-contacto">
            <h3 id="historial-contacto" className="eyebrow mb-2">
              Historial · {history.length}
            </h3>
            <ul className="space-y-1">
              {history.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/inbox?c=${item.id}`}
                    className={clsx(
                      "flex items-center gap-2 rounded-lg px-2 py-1.5 text-[0.75rem] hover:bg-surface-2",
                      item.id === conversation?.id && "bg-accent/[0.06]",
                    )}
                  >
                    <ChannelIcon channel={item.channel} size={12} />
                    <span className="min-w-0 flex-1 truncate text-text">{item.lastMessage}</span>
                    <span className="text-muted">{STATUS_LABEL[item.status]}</span>
                    <span className="tabular font-mono text-[0.625rem] text-muted">{shortTime(item.lastMessageAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {contact ? <InternalNotes contactId={contact.id} /> : null}

        <section aria-labelledby="bandeja-aprobaciones">
          <h3 id="bandeja-aprobaciones" className="eyebrow mb-3 flex items-center justify-between">
            Aprobaciones
            <span className="tabular font-mono normal-case tracking-normal">{approvals.length} pendientes</span>
          </h3>
          {approvals.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl border border-dashed border-border px-3 py-3 text-[0.75rem] text-muted">
              <ShieldCheck size={16} strokeWidth={1.75} className="shrink-0 text-accent" aria-hidden="true" />
              Todo al día. Las propuestas de IA o n8n esperarán aquí tu aprobación.
            </div>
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
