import { useCallback, useEffect, useState } from "react";

const HEALTH_URL = "https://staysecure.sh/api/health";
const POLL_MS = 30000;

const STATUS_META = {
  ok: {
    label: "Operational",
    color: "var(--ds-ok)",
    bg: "rgba(52, 211, 153, 0.08)",
    border: "rgba(52, 211, 153, 0.25)",
  },
  degraded: {
    label: "Degraded",
    color: "var(--ds-degraded)",
    bg: "rgba(251, 191, 36, 0.08)",
    border: "rgba(251, 191, 36, 0.25)",
  },
  down: {
    label: "Outage",
    color: "var(--ds-down)",
    bg: "rgba(248, 113, 113, 0.08)",
    border: "rgba(248, 113, 113, 0.25)",
  },
};

const COMPONENT_LABELS = {
  api: "API",
  mcp: "MCP",
  database: "Database",
  cache: "Cache",
  queue: "Queue",
  notifications: "Notifications",
  server: "Server",
  agents: "Agents",
};

const AGENT_ICONS = {
  rook: "/assets/rook-w.png",
  pawn: "/assets/pawn-w.png",
};

const AGENT_ORDER = ["rook", "pawn"];

function statusMeta(status) {
  return STATUS_META[status] || STATUS_META.down;
}

function formatTime(iso) {
  if (!iso) {
    return "—";
  }

  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatDualTime(iso) {
  if (!iso) {
    return "—";
  }

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  try {
    const local = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(date);
    const utc = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
      timeZoneName: "short",
    }).format(date);

    return `${local} · ${utc}`;
  } catch {
    return formatTime(iso);
  }
}

function formatCompactDay(date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatDayLabel(date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function formatDuration(startedAt, endedAt) {
  if (!startedAt || !endedAt) {
    return null;
  }

  const start = new Date(startedAt).getTime();
  const end = new Date(endedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) {
    return null;
  }

  const minutes = Math.max(1, Math.round((end - start) / 60000));
  if (minutes < 60) {
    return `Lasted ${minutes} min`;
  }

  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? `Lasted ${hours} hr` : `Lasted ${hours} hr ${rem} min`;
}

function impactLabel(impact) {
  if (impact === "outage") {
    return "Major outage";
  }
  if (impact === "degraded") {
    return "Degraded";
  }
  return "Notice";
}

function componentLabel(component) {
  if (!component) {
    return null;
  }
  return COMPONENT_LABELS[component] || component;
}

const SERVICE_LINKS = {
  api: {
    href: "https://staysecure.sh/api",
    label: "staysecure.sh/api",
  },
  mcp: {
    href: "https://staysecure.sh/mcp",
    label: "staysecure.sh/mcp",
  },
};

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function dayOverlapsRange(dayStart, rangeStart, rangeEnd) {
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCHours(23, 59, 59, 999);
  if (rangeStart > dayEnd) {
    return false;
  }
  if (rangeEnd && rangeEnd < dayStart) {
    return false;
  }
  return true;
}

function buildThirtyDayHistory(incidents = [], outage = false) {
  const today = startOfUtcDay(new Date());
  const days = [];

  for (let offset = 29; offset >= 0; offset -= 1) {
    const day = new Date(today);
    day.setUTCDate(today.getUTCDate() - offset);

    let level = "ok";
    const dayIncidents = [];

    for (const incident of incidents) {
      if (!incident || !incident.started_at) {
        continue;
      }

      const startedAt = new Date(incident.started_at);
      if (Number.isNaN(startedAt.getTime())) {
        continue;
      }

      const resolvedAt = incident.resolved_at
        ? new Date(incident.resolved_at)
        : incident.status === "in_progress"
          ? new Date()
          : null;

      if (resolvedAt && Number.isNaN(resolvedAt.getTime())) {
        continue;
      }
      if (!dayOverlapsRange(day, startedAt, resolvedAt)) {
        continue;
      }

      dayIncidents.push(incident);

      if (incident.impact === "outage") {
        level = "down";
      } else if (incident.impact === "degraded" && level !== "down") {
        level = "degraded";
      }
    }

    if (offset === 0 && outage) {
      level = "down";
    }

    days.push({
      date: day,
      level,
      label: formatDayLabel(day),
      incidents: dayIncidents,
    });
  }

  return days;
}

function HistoryDay({ day, levelColor, levelLabel }) {
  const [open, setOpen] = useState(false);
  const hasIncidents = day.incidents.length > 0;
  const stateCopy =
    day.level === "ok"
      ? "No incidents"
      : day.level === "degraded"
        ? "Degraded performance"
        : "Service outage";

  return (
    <div
      className="history-day relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <button
        type="button"
        className="history-day-btn aspect-square min-h-[8px] w-full rounded-ss border border-white/10 outline-none transition duration-150 ease-out hover:z-10 hover:scale-125 hover:border-white/40 hover:brightness-125 focus-visible:z-10 focus-visible:scale-125 focus-visible:border-white/50 focus-visible:brightness-125"
        style={{
          background: levelColor[day.level],
          opacity: day.level === "ok" ? 0.7 : 1,
        }}
        aria-label={`${day.label}: ${stateCopy}`}
      />

      {open && (
        <div
          role="tooltip"
          className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 z-30 w-max max-w-[233px] -translate-x-1/2 rounded-ss border border-white/15 bg-[#0a0a0a] px-[13px] py-[10px] shadow-[0_8px_24px_rgba(0,0,0,0.55)]"
        >
          <p className="text-[13px] font-medium text-white/80">{day.label}</p>
          <div className="mt-[5px] flex items-center gap-[8px]">
            <span
              className="inline-block h-[8px] w-[8px] rounded-ss"
              style={{ background: levelColor[day.level] }}
            />
            <p className="text-[13px]" style={{ color: levelColor[day.level] }}>
              {levelLabel[day.level]}
            </p>
          </div>
          <p className="mt-[5px] text-[12px] text-white/45">
            {hasIncidents
              ? day.incidents.map((incident) => incident.title).join(" · ")
              : "No incidents"}
          </p>
          <span className="absolute left-1/2 top-full h-0 w-0 -translate-x-1/2 border-x-[5px] border-t-[5px] border-x-transparent border-t-white/15" />
        </div>
      )}
    </div>
  );
}

function HistoryStrip({ incidents = [], outage = false }) {
  const days = buildThirtyDayHistory(incidents, outage);
  const levelColor = {
    ok: "var(--ds-ok)",
    degraded: "var(--ds-degraded)",
    down: "var(--ds-down)",
  };
  const levelLabel = {
    ok: "Operational",
    degraded: "Degraded",
    down: "Outage",
  };

  return (
    <div className="mt-[21px]">
      <div className="flex items-center justify-between gap-[13px]">
        <p className="text-[13px] text-white/45">Last 30 days</p>
        <div className="flex items-center gap-[13px] text-[10px] text-white/35">
          <span className="inline-flex items-center gap-[5px]">
            <span className="inline-block h-[8px] w-[8px] rounded-ss" style={{ background: levelColor.ok }} />
            OK
          </span>
          <span className="inline-flex items-center gap-[5px]">
            <span
              className="inline-block h-[8px] w-[8px] rounded-ss"
              style={{ background: levelColor.degraded }}
            />
            Degraded
          </span>
          <span className="inline-flex items-center gap-[5px]">
            <span className="inline-block h-[8px] w-[8px] rounded-ss" style={{ background: levelColor.down }} />
            Outage
          </span>
        </div>
      </div>
      <div
        className="mt-[13px] grid gap-[3px]"
        style={{ gridTemplateColumns: "repeat(30, minmax(0, 1fr))" }}
        aria-label="Status history for the last 30 days"
      >
        {days.map((day) => (
          <HistoryDay
            key={day.date.toISOString()}
            day={day}
            levelColor={levelColor}
            levelLabel={levelLabel}
          />
        ))}
      </div>
    </div>
  );
}

function StatusDot({ status, size = 8 }) {
  const meta = statusMeta(status);
  return (
    <span
      className="pulse-dot inline-block rounded-full"
      style={{
        width: size,
        height: size,
        background: meta.color,
        boxShadow: `0 0 0 3px ${meta.bg}`,
      }}
      aria-hidden="true"
    />
  );
}

function Header() {
  return (
    <header className="sticky top-0 z-50 border-b border-white/10 bg-black/90 backdrop-blur-sm">
      <div className="mx-auto flex h-[55px] max-w-[55rem] items-center justify-between px-[21px]">
        <div className="flex items-center gap-[13px]">
          <a href="https://staysecure.sh" aria-label="StaySecure home">
            <img src="/assets/logo-w.svg" alt="StaySecure" className="h-[21px] w-auto" />
          </a>
          <span className="text-white/25" aria-hidden="true">
            |
          </span>
          <span className="text-[13px] font-medium text-white/45">Status</span>
        </div>
        <a
          href="https://www.staysecure.sh"
          target="_blank"
          rel="noreferrer"
          className="text-[13px] text-white/55 transition-colors hover:text-white/80"
        >
          www.staysecure.sh
        </a>
      </div>
    </header>
  );
}

function OverallBanner({ data, loading, error }) {
  if (loading && !data) {
    return (
      <section className="enter rounded-ss border border-white/10 bg-panel p-[34px]">
        <div className="h-[13px] w-[89px] animate-pulse bg-white/[0.06]" />
        <div className="mt-[13px] h-[34px] w-[233px] animate-pulse bg-white/[0.06]" />
        <div className="mt-[8px] h-[13px] w-[144px] animate-pulse bg-white/[0.04]" />
      </section>
    );
  }

  if (error && !data) {
    return (
      <section
        className="enter rounded-ss border p-[34px]"
        style={{
          borderColor: STATUS_META.down.border,
          background: STATUS_META.down.bg,
        }}
      >
        <p className="text-[13px] font-medium text-white/55">Status</p>
        <h1 className="mt-[8px] text-[34px] font-semibold leading-none tracking-tight text-white sm:text-[55px]">
          Unable to reach health API
        </h1>
        <p className="mt-[13px] max-w-[34rem] text-[13px] leading-relaxed text-white/55">{error}</p>
      </section>
    );
  }

  const status = data?.outage ? "down" : data?.status || "down";
  const meta = statusMeta(status);
  const headline =
    status === "ok"
      ? "All systems operational"
      : status === "degraded"
        ? "Some systems are degraded"
        : "Service disruption";

  return (
    <section
      className="enter rounded-ss border p-[34px]"
      style={{ borderColor: meta.border, background: meta.bg }}
    >
      <div className="flex flex-wrap items-center gap-[8px]">
        <StatusDot status={status} size={10} />
        <p className="text-[13px] font-medium" style={{ color: meta.color }}>
          {meta.label}
        </p>
      </div>
      <h1 className="mt-[13px] text-[34px] font-semibold leading-none tracking-tight text-white sm:text-[55px]">
        {headline}
      </h1>
      <p className="mt-[13px] text-[13px] text-white/55">
        Last checked {formatTime(data?.checked_at)}
        {typeof data?.latency_ms === "number" ? ` · ${data.latency_ms.toFixed(1)} ms` : ""}
      </p>
      <HistoryStrip incidents={data?.incidents || []} outage={Boolean(data?.outage)} />
    </section>
  );
}

function VersionBadge({ version }) {
  if (!version) {
    return (
      <span className="rounded-ss border border-white/10 bg-white/[0.04] px-[8px] py-[3px] text-[10px] font-medium text-white/45">
        No version
      </span>
    );
  }

  return (
    <span className="rounded-ss border border-white/10 bg-white/[0.06] px-[8px] py-[3px] text-[10px] font-medium text-white/55">
      v{version}
    </span>
  );
}

function StatusRow({ title, subtitle, status, leading }) {
  const meta = statusMeta(status);

  return (
    <div className="flex items-center justify-between gap-[13px] py-[13px]">
      <div className="flex min-w-0 items-center gap-[13px]">
        {leading}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-[8px]">
            <p className="text-[13px] font-medium text-white/80">{title}</p>
            {subtitle}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-[8px]">
        <StatusDot status={status} />
        <span className="text-[13px]" style={{ color: meta.color }}>
          {meta.label}
        </span>
      </div>
    </div>
  );
}

function ComponentList({ keys, components, loading }) {
  return (
    <div className="mt-[21px] divide-y divide-white/10 border-t border-white/10">
      {loading
        ? keys.map((key) => (
            <div key={key} className="flex items-center justify-between gap-[13px] py-[13px]">
              <div className="h-[13px] w-[89px] animate-pulse bg-white/[0.06]" />
              <div className="h-[13px] w-[55px] animate-pulse bg-white/[0.04]" />
            </div>
          ))
        : keys.map((key) => {
            const component = components?.[key];
            const latency =
              typeof component?.latency_ms === "number"
                ? `${component.latency_ms.toFixed(1)} ms`
                : null;

            return (
              <StatusRow
                key={key}
                title={COMPONENT_LABELS[key] || key}
                status={component?.status || "down"}
                subtitle={
                  latency ? (
                    <span className="rounded-ss border border-white/10 bg-white/[0.04] px-[8px] py-[3px] text-[10px] font-medium text-white/45">
                      {latency}
                    </span>
                  ) : null
                }
              />
            );
          })}
    </div>
  );
}

function ServicesPanel({ components, loading }) {
  const serviceKeys = ["api", "mcp"];

  return (
    <section className="enter rounded-ss border border-white/10 bg-panel p-[21px]">
      <h2 className="text-[13px] font-semibold text-white/80">Services</h2>
      <div className="mt-[21px] divide-y divide-white/10 border-t border-white/10">
        {loading
          ? serviceKeys.map((key) => (
              <div key={key} className="flex items-center justify-between gap-[13px] py-[13px]">
                <div className="h-[13px] w-[89px] animate-pulse bg-white/[0.06]" />
                <div className="h-[13px] w-[55px] animate-pulse bg-white/[0.04]" />
              </div>
            ))
          : serviceKeys.map((key) => {
              const component = components?.[key];
              const meta = statusMeta(component?.status || "down");
              const latency =
                typeof component?.latency_ms === "number"
                  ? `${component.latency_ms.toFixed(1)} ms`
                  : null;
              const link = SERVICE_LINKS[key];

              return (
                <div key={key} className="flex items-center justify-between gap-[13px] py-[13px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <p className="text-[13px] font-medium text-white/80">
                        {COMPONENT_LABELS[key] || key}
                      </p>
                      {latency ? (
                        <span className="rounded-ss border border-white/10 bg-white/[0.04] px-[8px] py-[3px] text-[10px] font-medium text-white/45">
                          {latency}
                        </span>
                      ) : null}
                    </div>
                    {link ? (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-[5px] inline-block text-[12px] text-white/35 transition-colors hover:text-white/60"
                      >
                        {link.label}
                      </a>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-[8px]">
                    <StatusDot status={component?.status || "down"} />
                    <span className="text-[13px]" style={{ color: meta.color }}>
                      {meta.label}
                    </span>
                  </div>
                </div>
              );
            })}
      </div>
    </section>
  );
}

function PlatformPanel({ components, loading, onRefresh, refreshing }) {
  const platformKeys = ["database", "cache", "queue", "notifications", "server"];

  return (
    <section className="enter rounded-ss border border-white/10 bg-panel p-[21px]">
      <div className="flex items-center justify-between gap-[13px]">
        <h2 className="text-[13px] font-semibold text-white/80">Platform</h2>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || refreshing}
          className="rounded-ss border border-white/10 bg-white/[0.03] px-[13px] py-[8px] text-[13px] text-white/55 transition-colors hover:border-white/20 hover:text-white/80 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Refresh
        </button>
      </div>
      <ComponentList keys={platformKeys} components={components} loading={loading} />
    </section>
  );
}

function AgentsPanel({ agentsComponent }) {
  const status = agentsComponent?.status || "down";
  const meta = statusMeta(status);
  const agents = [...(agentsComponent?.agents || [])].sort((a, b) => {
    const ai = AGENT_ORDER.indexOf(a.slug);
    const bi = AGENT_ORDER.indexOf(b.slug);
    const aRank = ai === -1 ? 99 : ai;
    const bRank = bi === -1 ? 99 : bi;
    if (aRank !== bRank) {
      return aRank - bRank;
    }
    return String(a.name || "").localeCompare(String(b.name || ""));
  });

  return (
    <section className="enter rounded-ss border border-white/10 bg-panel p-[21px]">
      <div className="flex items-center justify-between gap-[13px]">
        <h2 className="text-[13px] font-semibold text-white/80">Agents</h2>
        <div className="flex items-center gap-[8px]">
          <StatusDot status={status} />
          <span className="text-[13px]" style={{ color: meta.color }}>
            {meta.label}
          </span>
        </div>
      </div>
      <div className="mt-[21px] divide-y divide-white/10 border-t border-white/10">
        {agents.length === 0 ? (
          <p className="py-[13px] text-[13px] text-white/45">No agents reported.</p>
        ) : (
          agents.map((agent) => {
            const icon = AGENT_ICONS[agent.slug];

            return (
              <StatusRow
                key={agent.slug}
                title={agent.name}
                status={agent.status}
                leading={
                  icon ? (
                    <img
                      src={icon}
                      alt=""
                      width="21"
                      height="21"
                      className="h-[21px] w-[21px] shrink-0 object-contain"
                    />
                  ) : (
                    <span className="flex h-[21px] w-[21px] shrink-0 items-center justify-center rounded-ss border border-white/10 bg-white/[0.04] text-[10px] text-white/45">
                      {(agent.name || "?").slice(0, 1)}
                    </span>
                  )
                }
                subtitle={<VersionBadge version={agent.latest_version} />}
              />
            );
          })
        )}
      </div>
    </section>
  );
}

function buildIncidentUpdates(incident) {
  const label = componentLabel(incident.component) || "Service";
  const updates = [];
  const isMaintenance =
    typeof incident.title === "string" &&
    incident.title.toLowerCase().includes("maintenance");

  if (incident.status === "resolved" && incident.resolved_at) {
    updates.push({
      id: `${incident.id}-resolved`,
      label: "Resolved",
      tone: "resolved",
      at: incident.resolved_at,
      body:
        typeof incident.resolved_summary === "string" &&
        incident.resolved_summary.trim() !== ""
          ? incident.resolved_summary.trim()
          : `${label} is working normally again.`,
    });
  }

  if (incident.started_at) {
    updates.push({
      id: `${incident.id}-started`,
      label: isMaintenance ? "Maintenance" : "Investigating",
      tone: incident.status === "resolved" ? "neutral" : "active",
      at: incident.started_at,
      body: incident.summary,
    });
  }

  return updates;
}

function groupIncidentsByDay(incidents = []) {
  const today = startOfUtcDay(new Date());
  const groups = new Map();

  groups.set(today.toISOString(), {
    date: today,
    label: formatCompactDay(today),
    incidents: [],
  });

  for (const incident of incidents) {
    if (!incident?.started_at) {
      continue;
    }

    const startedAt = new Date(incident.started_at);
    if (Number.isNaN(startedAt.getTime())) {
      continue;
    }

    const day = startOfUtcDay(startedAt);
    const key = day.toISOString();
    if (!groups.has(key)) {
      groups.set(key, {
        date: day,
        label: formatCompactDay(day),
        incidents: [],
      });
    }
    groups.get(key).incidents.push(incident);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      incidents: [...group.incidents].sort((a, b) => {
        const aTime = new Date(a.started_at || 0).getTime();
        const bTime = new Date(b.started_at || 0).getTime();
        return bTime - aTime;
      }),
    }))
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

function IncidentUpdateRow({ update }) {
  const labelColor =
    update.tone === "resolved"
      ? "var(--ds-ok)"
      : update.tone === "active"
        ? "var(--ds-degraded)"
        : "rgba(255,255,255,0.8)";

  return (
    <div className="grid gap-[8px] py-[13px] sm:grid-cols-[144px_minmax(0,1fr)] sm:gap-[21px]">
      <div>
        <p className="text-[13px] font-semibold" style={{ color: labelColor }}>
          {update.label}
        </p>
        <p className="mt-[3px] text-[11px] leading-snug text-white/35">{formatDualTime(update.at)}</p>
      </div>
      <p className="text-[13px] leading-relaxed text-white/55">{update.body}</p>
    </div>
  );
}

function IncidentCard({ incident }) {
  const service = componentLabel(incident.component);
  const duration = formatDuration(
    incident.started_at,
    incident.resolved_at || (incident.status === "in_progress" ? new Date().toISOString() : null),
  );
  const metaParts = [impactLabel(incident.impact), duration, service].filter(Boolean);
  const updates = buildIncidentUpdates(incident);

  return (
    <article className="rounded-ss border border-white/10 bg-white/[0.03] px-[16px] py-[13px] sm:px-[21px]">
      <div className="border-b border-white/10 pb-[13px]">
        <h3 className="text-[15px] font-semibold leading-snug text-white/90">{incident.title}</h3>
        <p className="mt-[5px] text-[12px] text-white/40">{metaParts.join(" · ")}</p>
      </div>
      <div className="divide-y divide-white/10">
        {updates.map((update) => (
          <IncidentUpdateRow key={update.id} update={update} />
        ))}
      </div>
    </article>
  );
}

function IncidentsPanel({ incidents = [], outage }) {
  const days = groupIncidentsByDay(incidents);

  return (
    <section className="enter rounded-ss border border-white/10 bg-panel p-[21px]">
      <div className="flex items-center justify-between gap-[13px]">
        <h2 className="text-[13px] font-semibold text-white/80">Incidents</h2>
        {outage && (
          <span className="text-[13px] font-medium" style={{ color: "var(--ds-down)" }}>
            Outage declared
          </span>
        )}
      </div>

      <div className="mt-[21px] space-y-[21px] border-t border-white/10 pt-[21px]">
        {days.map((day) => (
          <div
            key={day.date.toISOString()}
            className="grid gap-[13px] sm:grid-cols-[89px_minmax(0,1fr)] sm:gap-[21px]"
          >
            <p className="pt-[2px] text-[13px] font-medium text-white/45">{day.label}</p>
            <div className="min-w-0 space-y-[13px]">
              {day.incidents.length === 0 ? (
                <p className="text-[13px] text-white/45">No incidents reported.</p>
              ) : (
                day.incidents.map((incident) => (
                  <IncidentCard key={incident.id} incident={incident} />
                ))
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="mt-[55px] border-t border-white/10 py-[34px]">
      <div className="mx-auto flex max-w-[55rem] flex-col items-center gap-[13px] px-[21px] text-center">
        <a
          href="/llms.txt"
          className="text-[13px] font-medium text-white/55 transition-colors hover:text-white/80"
        >
          For agents
        </a>
        <p className="text-[13px] text-white/35">© 2026 StaySecure. made with thinking and coffee ☕</p>
      </div>
    </footer>
  );
}

export default function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const response = await fetch(HEALTH_URL, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      const payload = await response.json();
      if (!payload || typeof payload !== "object") {
        throw new Error("Unexpected health response");
      }
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err?.message || "Failed to load status");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load(false);
    const id = setInterval(() => load(true), POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  const components = data?.components || {};

  return (
    <div className="relative z-10 min-h-screen">
      <Header />
      <main className="mx-auto max-w-[55rem] px-[21px] py-[34px] sm:py-[55px]">
        <OverallBanner data={data} loading={loading} error={error} />

        <div className="mt-[34px]">
          <ServicesPanel components={components} loading={loading && !data} />
        </div>

        <div className="mt-[13px]">
          <PlatformPanel
            components={components}
            loading={loading && !data}
            refreshing={refreshing}
            onRefresh={() => load(true)}
          />
        </div>

        <div className="mt-[13px]">
          {loading && !data ? (
            <div className="rounded-ss border border-white/10 bg-panel p-[21px]">
              <div className="h-[13px] w-[55px] animate-pulse bg-white/[0.06]" />
              <div className="mt-[21px] h-[34px] animate-pulse bg-white/[0.04]" />
            </div>
          ) : (
            <AgentsPanel agentsComponent={components.agents} />
          )}
        </div>

        <div className="mt-[13px]">
          {loading && !data ? (
            <div className="rounded-ss border border-white/10 bg-panel p-[21px]">
              <div className="h-[13px] w-[89px] animate-pulse bg-white/[0.06]" />
              <div className="mt-[21px] h-[34px] animate-pulse bg-white/[0.04]" />
            </div>
          ) : (
            <IncidentsPanel incidents={data?.incidents || []} outage={Boolean(data?.outage)} />
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
