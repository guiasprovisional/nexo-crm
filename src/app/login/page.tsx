"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, LockKeyhole } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("owner@nexo.local");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? "No se pudo iniciar sesión");
      router.push("/inbox");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar sesión");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="grid min-h-screen bg-surface lg:grid-cols-[1.05fr_1fr]">
      <section
        aria-hidden="true"
        className="relative hidden overflow-hidden bg-navy p-12 text-white lg:flex lg:flex-col lg:justify-between"
      >
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(700px_420px_at_20%_10%,rgb(8_102_255/0.45),transparent_60%),radial-gradient(500px_360px_at_90%_100%,rgb(0_82_204/0.35),transparent_60%)]" />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgb(255_255_255/0.05)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.05)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />

        <div className="relative flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-[11px] bg-white/10 ring-1 ring-white/20 backdrop-blur">
            <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 18V6l12 12V6" /></svg>
          </span>
          <span className="font-display text-lg font-semibold tracking-[-0.03em]">Nexo</span>
        </div>

        <div className="relative max-w-md">
          <p className="eyebrow !text-white/55">CRM conversacional</p>
          <p className="mt-4 font-display text-[2.6rem] font-semibold leading-[1.05] tracking-[-0.045em]">
            Cada conversación,
            <br />
            <span className="text-[#7FB2FF]">un solo lugar.</span>
          </p>
          <p className="mt-5 text-[0.9375rem] leading-relaxed text-white/65">
            Telegram, web y n8n en una bandeja unificada. La IA propone; tu equipo decide.
          </p>

          <div className="mt-10 space-y-2.5">
            {[
              { who: "Cliente · Telegram", text: "Hola, quisiera una cotización", side: "in" },
              { who: "Propuesta pendiente de aprobación", text: "Con gusto. ¿Para cuántas personas?", side: "out" },
            ].map((m) => (
              <div
                key={m.text}
                className={`w-fit max-w-[85%] rounded-2xl border px-4 py-2.5 backdrop-blur ${
                  m.side === "in" ? "border-white/10 bg-white/[0.06]" : "ml-auto border-[#0866FF]/50 bg-[#0866FF]/25"
                }`}
              >
                <p className="font-mono text-[0.625rem] uppercase tracking-[0.14em] text-white/45">{m.who}</p>
                <p className="mt-0.5 text-sm text-white/90">{m.text}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="relative font-mono text-[0.6875rem] tracking-wide text-white/40">
          Top Learning · Diplomado IA y Automatización con n8n
        </p>
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[22rem] animate-rise">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <span className="grid size-9 place-items-center rounded-[11px] bg-navy text-white">
              <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 18V6l12 12V6" /></svg>
            </span>
            <span className="font-display text-lg font-semibold tracking-[-0.03em] text-navy">Nexo</span>
          </div>

          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.04em] text-navy">Bienvenido de nuevo</h1>
          <p className="mt-1.5 text-sm text-muted">Entra a tu espacio de conversaciones.</p>

          <form onSubmit={submit} className="mt-8 space-y-5">
            <div>
              <label className="label" htmlFor="email">Correo</label>
              <input id="email" className="input !min-h-11" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div>
              <label className="label" htmlFor="password">Contraseña</label>
              <input id="password" className="input !min-h-11" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
            </div>

            {error && (
              <p role="alert" className="rounded-[10px] border border-danger/25 bg-danger/5 px-3 py-2.5 text-sm text-danger">
                {error}
              </p>
            )}

            <button className="btn-primary !min-h-11 w-full" type="submit" disabled={loading}>
              {loading ? "Entrando…" : "Entrar"}
              <ArrowRight size={16} strokeWidth={1.75} />
            </button>
          </form>

          <p className="mt-8 flex items-start gap-2 border-t border-border pt-5 text-xs leading-relaxed text-muted">
            <LockKeyhole size={13} strokeWidth={1.75} className="mt-0.5 shrink-0" />
            Contraseñas guardadas con bcrypt. La sesión viaja en una cookie HttpOnly.
          </p>
        </div>
      </section>
    </main>
  );
}
