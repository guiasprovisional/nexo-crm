import clsx from "clsx";
import { UserRound } from "lucide-react";
import type { ConversationView } from "@/lib/contracts";
import { ChannelIcon } from "../ChannelIcon";
import { Avatar } from "../ui";
import { SlaChip } from "./SlaChip";
import { hasHumanAttention, intentKeyFromLabels, intentLabel, shortTime } from "./format";

type Props = {
  conversation: ConversationView;
  active: boolean;
  labelColors: Record<string, string>;
  onSelect: (id: string) => void;
};

const PRIORITY_BARS: Record<string, number> = { low: 1, normal: 2, high: 3, urgent: 4 };

const INTENT_CHIP_CLASS: Record<string, string> = {
  ventas: "border-accent/25 bg-accent/5 text-accent",
  soporte: "border-info/25 bg-info/5 text-info",
  queja: "border-danger/30 bg-danger/5 text-danger",
  humano: "border-warning/30 bg-warning/10 text-warning",
  otro: "border-border bg-surface-3 text-muted",
};

export function ConversationItem({ conversation, active, labelColors, onSelect }: Props) {
  const unread = conversation.unread > 0 && conversation.status !== "resolved";
  const bars = PRIORITY_BARS[conversation.priority] ?? 2;
  const urgent = conversation.priority === "urgent";
  const intentKey = intentKeyFromLabels(conversation.labels);
  const humanAttention = hasHumanAttention(conversation.labels);

  return (
    <button
      type="button"
      onClick={() => onSelect(conversation.id)}
      aria-current={active ? "true" : undefined}
      data-conversation-id={conversation.id}
      className={clsx(
        "group relative w-full rounded-xl px-3 py-3 text-left transition-all duration-150",
        active
          ? "bg-surface shadow-[0_1px_2px_rgb(20_35_60/0.06),0_8px_24px_-12px_rgb(8_102_255/0.35)] ring-1 ring-accent/25"
          : "hover:bg-surface/70",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="relative shrink-0">
          <Avatar name={conversation.contactName} size={38} />
          <span className="absolute -bottom-1 -right-1 grid size-[18px] place-items-center rounded-full bg-surface text-navy ring-2 ring-surface-2 shadow-sm">
            <ChannelIcon channel={conversation.channel} size={11} />
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={clsx("min-w-0 flex-1 truncate text-[0.8125rem]", unread ? "font-semibold text-navy" : "font-medium text-text")}>
              {conversation.contactName}
            </span>
            <span className={clsx("tabular shrink-0 font-mono text-[0.625rem]", unread ? "text-accent" : "text-muted")}>
              {shortTime(conversation.lastMessageAt)}
            </span>
          </div>

          <div className="mt-0.5 flex items-center gap-2">
            <p className={clsx("min-w-0 flex-1 truncate text-[0.78rem]", unread ? "text-text" : "text-muted")}>
              {conversation.lastMessage || "Sin mensajes todavía"}
            </p>
            {unread ? (
              <span className="tabular grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 font-mono text-[0.625rem] font-semibold text-white shadow-[0_0_0_3px_rgb(8_102_255/0.12)]">
                {conversation.unread}
              </span>
            ) : null}
          </div>

          <div className="mt-2 flex items-center gap-1.5">
            <span
              className="flex h-3 items-end gap-[2px]"
              title={`Prioridad ${conversation.priority}`}
              aria-label={`Prioridad ${conversation.priority}`}
            >
              {[1, 2, 3, 4].map((step) => (
                <span
                  key={step}
                  className={clsx(
                    "w-[3px] rounded-full",
                    step <= bars ? (urgent ? "bg-danger" : "bg-navy/70") : "bg-border",
                  )}
                  style={{ height: `${4 + step * 2}px` }}
                />
              ))}
            </span>
            <SlaChip dueAt={conversation.slaDueAt} status={conversation.status} compact />
            {conversation.automationMode === "human" ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-navy/[0.06] px-1.5 py-0.5 text-[0.625rem] font-medium text-navy">
                <UserRound size={10} strokeWidth={2} aria-hidden="true" />
                Humano
              </span>
            ) : null}
            <span className="ml-auto flex items-center gap-1">
              {conversation.labels.slice(0, 3).map((name) => (
                <span
                  key={name}
                  title={name}
                  className="size-2 rounded-full ring-2 ring-surface-2"
                  style={{ background: labelColors[name] ?? "#94a3b8" }}
                />
              ))}
            </span>
          </div>

          {intentKey || humanAttention ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {intentKey ? (
                <span className={clsx("rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium", INTENT_CHIP_CLASS[intentKey] ?? INTENT_CHIP_CLASS.otro)}>
                  {intentLabel(intentKey)}
                </span>
              ) : null}
              {humanAttention ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-navy/[0.06] px-2 py-0.5 text-[0.6875rem] font-medium text-navy">
                  <UserRound size={10} strokeWidth={2} aria-hidden="true" />
                  Atención humana
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </button>
  );
}
