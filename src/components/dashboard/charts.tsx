"use client";

import { useState } from "react";

const DOW = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function shortDay(day: string) {
  const [, m, d] = day.split("-");
  return `${Number(d)}/${Number(m)}`;
}

/** Área doble: entrantes (azul) vs salientes (navy), con tooltip por día. */
export function VolumeChart({ data }: { data: { day: string; inbound: number; outbound: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 220;
  const pad = { l: 32, r: 12, t: 14, b: 26 };
  const max = Math.max(4, ...data.flatMap((d) => [d.inbound, d.outbound]));
  const niceMax = Math.ceil(max / 4) * 4;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, data.length - 1);
  const y = (v: number) => H - pad.b - (v / niceMax) * (H - pad.t - pad.b);
  const line = (key: "inbound" | "outbound") => data.map((d, i) => `${i ? "L" : "M"}${x(i)},${y(d[key])}`).join(" ");
  const area = (key: "inbound" | "outbound") => `${line(key)} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const step = Math.ceil(data.length / 7);
  const h = hover === null ? null : data[hover];

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Mensajes por día">
        <defs>
          <linearGradient id="g-in" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#0866ff" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0866ff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="g-out" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#14233c" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#14233c" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={W - pad.r} y1={y(niceMax * f)} y2={y(niceMax * f)} stroke="#e2e8f0" strokeDasharray={f ? "3 4" : undefined} />
            <text x={pad.l - 8} y={y(niceMax * f) + 3} textAnchor="end" className="fill-muted font-mono text-[9px]">
              {Math.round(niceMax * f)}
            </text>
          </g>
        ))}
        <path d={area("outbound")} fill="url(#g-out)" />
        <path d={area("inbound")} fill="url(#g-in)" />
        <path d={line("outbound")} fill="none" stroke="#14233c" strokeWidth="1.5" strokeOpacity="0.55" strokeDasharray="4 3" />
        <path d={line("inbound")} fill="none" stroke="#0866ff" strokeWidth="2.25" strokeLinejoin="round" />
        {data.map((d, i) => (
          <g key={d.day}>
            {i % step === 0 || i === data.length - 1 ? (
              <text x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted font-mono text-[9px]">
                {shortDay(d.day)}
              </text>
            ) : null}
            <rect
              x={x(i) - (W - pad.l - pad.r) / data.length / 2}
              y={pad.t}
              width={(W - pad.l - pad.r) / data.length}
              height={H - pad.t - pad.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          </g>
        ))}
        {h && hover !== null ? (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#0866ff" strokeOpacity="0.3" />
            <circle cx={x(hover)} cy={y(h.inbound)} r="4.5" fill="#fff" stroke="#0866ff" strokeWidth="2" />
            <circle cx={x(hover)} cy={y(h.outbound)} r="3.5" fill="#fff" stroke="#14233c" strokeWidth="1.5" />
          </g>
        ) : null}
      </svg>
      {h && hover !== null ? (
        <div
          className="pointer-events-none absolute top-1 rounded-lg border border-border bg-white/95 px-3 py-2 text-[0.6875rem] shadow-lg backdrop-blur"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > data.length / 2 ? "-110%" : "10%"})` }}
        >
          <p className="font-mono text-muted">{h.day}</p>
          <p className="mt-1 text-accent">● Entrantes <b className="tabular">{h.inbound}</b></p>
          <p className="text-navy">● Salientes <b className="tabular">{h.outbound}</b></p>
        </div>
      ) : null}
    </div>
  );
}

/** Mapa de calor día × hora de mensajes entrantes. */
export function Heatmap({ data }: { data: number[][] }) {
  const max = Math.max(1, ...data.flat());
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[520px]">
        <div className="grid grid-cols-[2.25rem_repeat(24,minmax(0,1fr))] gap-[3px]">
          {data.map((row, d) => (
            <div key={d} className="contents">
              <span className="self-center font-mono text-[0.625rem] text-muted">{DOW[d]}</span>
              {row.map((v, h) => (
                <span
                  key={h}
                  title={`${DOW[d]} ${h}:00 · ${v} mensajes`}
                  className="aspect-square rounded-[4px] transition-transform hover:scale-125"
                  style={{
                    background: v ? `color-mix(in srgb, #0866ff ${Math.round(12 + (v / max) * 88)}%, #f1f5f9)` : "#f1f5f9",
                  }}
                />
              ))}
            </div>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-[2.25rem_repeat(24,minmax(0,1fr))] gap-[3px] font-mono text-[0.5625rem] text-muted">
          <span />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="text-center">{h % 3 === 0 ? h : ""}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Anillo de cumplimiento SLA. Cherry solo para incumplidos. */
export function SlaRing({ onTime, breached, atRisk }: { onTime: number; breached: number; atRisk: number }) {
  const total = onTime + breached;
  const pct = total ? Math.round((onTime / total) * 100) : null;
  const r = 52;
  const c = 2 * Math.PI * r;
  const okLen = total ? (onTime / total) * c : 0;
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 132 132" className="size-36 shrink-0 -rotate-90" role="img" aria-label="Cumplimiento SLA">
        <circle cx="66" cy="66" r={r} fill="none" stroke="#f1f5f9" strokeWidth="12" />
        {total ? <circle cx="66" cy="66" r={r} fill="none" stroke="#d92d40" strokeWidth="12" /> : null}
        {total ? (
          <circle cx="66" cy="66" r={r} fill="none" stroke="#0866ff" strokeWidth="12" strokeLinecap="round"
            strokeDasharray={`${okLen} ${c}`} className="transition-all duration-700" />
        ) : null}
        <text x="66" y="66" transform="rotate(90 66 66)" textAnchor="middle" dominantBaseline="central"
          className="fill-navy font-display text-[26px] font-semibold">
          {pct === null ? "—" : `${pct}%`}
        </text>
      </svg>
      <ul className="space-y-2.5 text-[0.8125rem]">
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-accent" />A tiempo <b className="tabular ml-auto pl-4 text-navy">{onTime}</b></li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-danger" />Incumplidos <b className="tabular ml-auto pl-4 text-navy">{breached}</b></li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-warning" />En riesgo (&lt;30 min) <b className="tabular ml-auto pl-4 text-navy">{atRisk}</b></li>
      </ul>
    </div>
  );
}

/** Mini sparkline para tarjetas KPI. */
export function Sparkline({ values, className = "" }: { values: number[]; className?: string }) {
  const W = 120;
  const H = 32;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i * W) / Math.max(1, values.length - 1)},${H - 2 - (v / max) * (H - 4)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={`h-8 w-full ${className}`} aria-hidden="true" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
