"use client";

import { Gauge, Sparkles } from "lucide-react";
import type { Insight } from "@/lib/insights";

export function InsightCard({ insight }: { insight: Insight }) {
  const r = 30;
  const c = Math.PI * r;
  const tier = insight.leadScore >= 70 ? "Caliente" : insight.leadScore >= 45 ? "Tibio" : "Frío";
  return (
    <section className="relative overflow-hidden rounded-2xl border border-accent/20 bg-gradient-to-br from-[#F3F7FF] to-white p-4" aria-label="Inteligencia de la conversación">
      <div className="pointer-events-none absolute -right-10 -top-10 size-32 rounded-full bg-accent/10 blur-2xl" />
      <p className="relative flex items-center gap-1.5 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-accent">
        <Sparkles size={12} aria-hidden="true" />
        Inteligencia · local
      </p>
      <div className="relative mt-3 flex items-center gap-4">
        <svg viewBox="0 0 76 44" className="w-24 shrink-0" role="img" aria-label={`Lead score ${insight.leadScore}`}>
          <path d="M8 40 A30 30 0 0 1 68 40" fill="none" stroke="#e2e8f0" strokeWidth="7" strokeLinecap="round" />
          <path d="M8 40 A30 30 0 0 1 68 40" fill="none" stroke="url(#ls)" strokeWidth="7" strokeLinecap="round"
            strokeDasharray={`${(insight.leadScore / 100) * c} ${c}`} className="transition-all duration-700" />
          <defs>
            <linearGradient id="ls" x1="0" x2="1"><stop offset="0" stopColor="#7aa7ff" /><stop offset="1" stopColor="#0866ff" /></linearGradient>
          </defs>
          <text x="38" y="38" textAnchor="middle" className="fill-navy font-display text-[15px] font-semibold">{insight.leadScore}</text>
        </svg>
        <div className="min-w-0">
          <p className="text-[0.6875rem] text-muted">Lead score</p>
          <p className="font-display text-base font-semibold text-navy">{tier}</p>
          <p className="text-[0.6875rem] text-muted">{insight.intentLabel}</p>
        </div>
      </div>
      <div className="relative mt-3">
        <div className="flex items-center justify-between text-[0.6875rem] text-muted">
          <span className="inline-flex items-center gap-1"><Gauge size={12} aria-hidden="true" />Urgencia</span>
          <span className="tabular font-mono">{insight.urgency}/100</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
          <div className={`h-full rounded-full transition-all duration-700 ${insight.urgency >= 70 ? "bg-danger" : "bg-accent"}`} style={{ width: `${Math.max(4, insight.urgency)}%` }} />
        </div>
      </div>
      {insight.signals.length ? (
        <ul className="relative mt-3 flex flex-wrap gap-1">
          {insight.signals.map((s) => (
            <li key={s} className="rounded-md bg-white px-1.5 py-0.5 text-[0.625rem] text-navy ring-1 ring-border">{s}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
