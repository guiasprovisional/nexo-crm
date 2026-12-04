"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, AtSign, BadgeCheck, UsersRound } from "lucide-react";
import type { AgentView, TeamView } from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { fetchApi } from "@/components/api";
import { Badge, EmptyState, ErrorBanner, LoadingState, PageHeader } from "@/components/ui";

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export default function EquiposPage() {
  const [teams, setTeams] = useState<TeamView[]>([]);
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [teamList, agentList] = await Promise.all([
        fetchApi<TeamView[]>("/api/teams"),
        fetchApi<AgentView[]>("/api/agents"),
      ]);
      setTeams(teamList);
      setAgents(agentList);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudo cargar equipos y agentes."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AppShell>
      <PageHeader
        eyebrow="Personas"
        title="Equipos"
        description="Quién atiende cada conversación. Los responsables se asignan desde la bandeja."
      >
        <Badge className="!px-3 !py-1.5 !text-xs">
          <UsersRound size={13} strokeWidth={1.75} aria-hidden="true" />
          <span className="tabular">{agents.length} agentes · {teams.length} equipos</span>
        </Badge>
      </PageHeader>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading ? <LoadingState label="Cargando equipos…" /> : null}

      {!loading ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <section aria-labelledby="equipos-titulo">
            <h2 id="equipos-titulo" className="mb-4 text-base font-semibold text-navy">
              Equipos configurados
            </h2>
            {teams.length === 0 ? (
              <div className="surface">
                <EmptyState
                  icon={UsersRound}
                  title="Sin equipos registrados"
                  description="Cuando se creen equipos en el workspace, verás aquí sus miembros."
                />
              </div>
            ) : (
              <ul className="space-y-4">
                {teams.map((team) => (
                  <li key={team.id} className="surface p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-text">{team.name}</h3>
                        {team.description ? (
                          <p className="mt-1 text-[0.8125rem] text-muted">{team.description}</p>
                        ) : null}
                      </div>
                      <Badge className="tabular !px-2 !py-0.5 !text-[0.625rem]">
                        {team.members.length} miembros
                      </Badge>
                    </div>
                    {team.members.length === 0 ? (
                      <p className="mt-4 text-[0.8125rem] text-muted">Este equipo todavía no tiene miembros.</p>
                    ) : (
                      <ul className="mt-4 divide-y divide-border border-t border-border">
                        {team.members.map((member) => (
                          <li key={member.id} className="flex items-center gap-3 py-2.5">
                            <span
                              className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-3 text-[0.625rem] font-semibold text-muted"
                              aria-hidden="true"
                            >
                              {initials(member.displayName)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[0.8125rem] font-medium text-text">
                                {member.displayName}
                              </span>
                              <span className="flex items-center gap-1 truncate font-mono text-[0.6875rem] text-muted">
                                <AtSign size={11} strokeWidth={1.75} aria-hidden="true" />
                                {member.email}
                              </span>
                            </span>
                            <Badge tone={member.active ? "success" : "neutral"} className="!px-2 !py-0.5 !text-[0.625rem]">
                              {member.active ? "Activo" : "Inactivo"}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="agentes-titulo">
            <div className="mb-4 flex items-baseline justify-between gap-2">
              <h2 id="agentes-titulo" className="text-base font-semibold text-navy">
                Todos los agentes
              </h2>
              <Link href="/inbox" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                Asignar en bandeja
                <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </div>
            {agents.length === 0 ? (
              <div className="surface">
                <EmptyState
                  icon={BadgeCheck}
                  title="Sin agentes registrados"
                  description="No hay agentes disponibles para asignar responsables."
                />
              </div>
            ) : (
              <ul className="surface divide-y divide-border px-4">
                {agents.map((agent) => (
                  <li key={agent.id} className="flex items-center gap-3 py-3.5">
                    <span
                      className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-3 text-[0.6875rem] font-semibold text-muted"
                      aria-hidden="true"
                    >
                      {initials(agent.displayName)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.8125rem] font-medium text-text">{agent.displayName}</span>
                      <span className="block truncate font-mono text-[0.6875rem] text-muted">{agent.email}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[0.6875rem] text-muted">{agent.role}</span>
                      <span className={`text-[0.6875rem] ${agent.active ? "text-success" : "text-muted"}`}>
                        {agent.active ? "Activo" : "Inactivo"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </AppShell>
  );
}
