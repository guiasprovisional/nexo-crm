/**
 * Analítica del dashboard. Todo sale de la base real; nada se inventa aquí.
 * Las fechas se agrupan en la zona horaria del negocio.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { getWorkspaceId } from "@/lib/repository";

const TZ = "America/Mexico_City";

export type AnalyticsView = {
  rangeDays: number;
  daily: { day: string; inbound: number; outbound: number; newConversations: number }[];
  heatmap: number[][]; // [díaSemana 0=lunes][hora 0-23] mensajes entrantes
  channels: { channel: string; total: number }[];
  pipeline: { stage: string; count: number; value: number }[];
  agents: { name: string; replies: number; resolved: number }[];
  sla: { onTime: number; breached: number; atRisk: number };
  totals: {
    inbound: number;
    outbound: number;
    inboundPrev: number;
    resolved: number;
    resolvedPrev: number;
    medianFirstResponseMin: number | null;
    automationShare: number | null; // % de respuestas hechas por bot
  };
};

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null ? 0 : Number(v));

async function rows(query: ReturnType<typeof sql>): Promise<Row[]> {
  const result = await db.execute(query);
  return result as unknown as Row[];
}

export async function getAnalytics(rangeDays = 14): Promise<AnalyticsView> {
  const days = Math.min(90, Math.max(7, Math.round(rangeDays)));
  const ws = await getWorkspaceId();
  const since = sql`(date_trunc('day', now() at time zone ${TZ}) - make_interval(days => ${days - 1})) at time zone ${TZ}`;
  const prevSince = sql`(date_trunc('day', now() at time zone ${TZ}) - make_interval(days => ${2 * days - 1})) at time zone ${TZ}`;
  const at = sql`coalesce(m."occurredAt", m."createdAt")`;

  const [daily, heat, channels, pipeline, agents, sla, totals] = await Promise.all([
    rows(sql`
      with d as (
        select generate_series(date_trunc('day', now() at time zone ${TZ}) - make_interval(days => ${days - 1}),
                               date_trunc('day', now() at time zone ${TZ}), interval '1 day')::date as day
      )
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*) from message m where m."workspaceId" = ${ws} and m.direction = 'inbound'
           and (${at} at time zone ${TZ})::date = d.day) as inbound,
        (select count(*) from message m where m."workspaceId" = ${ws} and m.direction = 'outbound'
           and (${at} at time zone ${TZ})::date = d.day) as outbound,
        (select count(*) from conversation c where c."workspaceId" = ${ws}
           and (c."createdAt" at time zone ${TZ})::date = d.day) as "newConversations"
      from d order by d.day`),
    rows(sql`
      select (extract(isodow from ${at} at time zone ${TZ}) - 1)::int as dow,
             extract(hour from ${at} at time zone ${TZ})::int as hour, count(*) as total
      from message m where m."workspaceId" = ${ws} and m.direction = 'inbound' and ${at} >= ${since}
      group by 1, 2`),
    rows(sql`
      select ch.type as channel, count(*) as total from conversation c
      join channel ch on ch.id = c."channelId"
      where c."workspaceId" = ${ws} group by ch.type order by total desc`),
    rows(sql`
      select stage, count(*) as count, coalesce(sum(value), 0) as value
      from opportunity where "workspaceId" = ${ws} group by stage`),
    rows(sql`
      select a."displayName" as name,
        (select count(*) from message m where m."senderAgentId" = a.id and ${at} >= ${since}) as replies,
        (select count(*) from conversation c where c."assigneeAgentId" = a.id and c.status = 'resolved'
           and c."resolvedAt" >= ${since}) as resolved
      from agent a where a."workspaceId" = ${ws} order by replies desc limit 6`),
    rows(sql`
      select
        count(*) filter (where "slaDueAt" is not null and coalesce("firstResponseAt", "resolvedAt") <= "slaDueAt") as "onTime",
        count(*) filter (where "slaDueAt" is not null and (coalesce("firstResponseAt", "resolvedAt") > "slaDueAt"
          or (coalesce("firstResponseAt", "resolvedAt") is null and status <> 'resolved' and "slaDueAt" < now()))) as breached,
        count(*) filter (where "slaDueAt" is not null and status <> 'resolved' and "firstResponseAt" is null
          and "slaDueAt" between now() and now() + interval '30 minutes') as "atRisk"
      from conversation where "workspaceId" = ${ws}`),
    rows(sql`
      select
        count(*) filter (where m.direction = 'inbound' and ${at} >= ${since}) as inbound,
        count(*) filter (where m.direction = 'outbound' and ${at} >= ${since}) as outbound,
        count(*) filter (where m.direction = 'inbound' and ${at} >= ${prevSince} and ${at} < ${since}) as "inboundPrev",
        count(*) filter (where m.direction = 'outbound' and m."senderType" = 'bot' and ${at} >= ${since}) as bot,
        (select count(*) from conversation c where c."workspaceId" = ${ws} and c."resolvedAt" >= ${since}) as resolved,
        (select count(*) from conversation c where c."workspaceId" = ${ws} and c."resolvedAt" >= ${prevSince}
           and c."resolvedAt" < ${since}) as "resolvedPrev",
        (select percentile_cont(0.5) within group (order by extract(epoch from (c."firstResponseAt" - c."createdAt")) / 60)
           from conversation c where c."workspaceId" = ${ws} and c."firstResponseAt" is not null) as median
      from message m where m."workspaceId" = ${ws}`),
  ]);

  const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const r of heat) heatmap[num(r.dow)][num(r.hour)] = num(r.total);

  const t = totals[0] ?? {};
  const outbound = num(t.outbound);
  const median = t.median == null ? null : Math.round(Number(t.median) * 10) / 10;

  return {
    rangeDays: days,
    daily: daily.map((r) => ({
      day: String(r.day),
      inbound: num(r.inbound),
      outbound: num(r.outbound),
      newConversations: num(r.newConversations),
    })),
    heatmap,
    channels: channels.map((r) => ({ channel: String(r.channel), total: num(r.total) })),
    pipeline: pipeline.map((r) => ({ stage: String(r.stage), count: num(r.count), value: num(r.value) })),
    agents: agents.map((r) => ({ name: String(r.name), replies: num(r.replies), resolved: num(r.resolved) })),
    sla: { onTime: num(sla[0]?.onTime), breached: num(sla[0]?.breached), atRisk: num(sla[0]?.atRisk) },
    totals: {
      inbound: num(t.inbound),
      outbound,
      inboundPrev: num(t.inboundPrev),
      resolved: num(t.resolved),
      resolvedPrev: num(t.resolvedPrev),
      medianFirstResponseMin: median,
      automationShare: outbound > 0 ? Math.round((num(t.bot) / outbound) * 100) : null,
    },
  };
}
