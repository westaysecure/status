import { useCallback, useEffect, useMemo, useState } from "react";

const HEALTH_URL = "https://staysecure.sh/api/health";
const POLL_MS = 30000;
const THEME_KEY = "ss-status-theme";
const INCIDENT_MONTHS = 3;

const STATUS_META = {
  ok: {
    label: "Operational",
    color: "var(--ds-ok)",
    bg: "color-mix(in srgb, var(--ds-ok) 10%, transparent)",
    border: "color-mix(in srgb, var(--ds-ok) 28%, transparent)",
  },
  degraded: {
    label: "Degraded",
    color: "var(--ds-degraded)",
    bg: "color-mix(in srgb, var(--ds-degraded) 10%, transparent)",
    border: "color-mix(in srgb, var(--ds-degraded) 28%, transparent)",
  },
  down: {
    label: "Outage",
    color: "var(--ds-down)",
    bg: "color-mix(in srgb, var(--ds-down) 10%, transparent)",
    border: "color-mix(in srgb, var(--ds-down) 28%, transparent)",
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

const SERVICE_LINKS = {
  api: { href: "https://staysecure.sh/api", label: "staysecure.sh/api" },
  mcp: { href: "https://staysecure.sh/mcp", label: "staysecure.sh/mcp" },
};

function statusMeta(status) {
  return STATUS_META[status] || STATUS_META.down;
}

const DATE_LOCALE = "en-US";

function formatCheckedAt(iso) {
  if (!iso) {
    return "—";
  }
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** Local wall-clock time only, e.g. "4:15 PM" */
function formatLocalTime(iso) {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE, {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(date);
  } catch {
    return iso;
  }
}

function formatMonthHeading(year, monthIndex) {
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    month: "long",
    year: year === new Date().getFullYear() ? undefined : "numeric",
  }).format(new Date(year, monthIndex, 1));
}

function formatDayNumber(date) {
  return new Intl.DateTimeFormat(DATE_LOCALE, { day: "2-digit" }).format(date);
}

function formatWeekday(date) {
  return new Intl.DateTimeFormat(DATE_LOCALE, { weekday: "short" }).format(date);
}

function formatDayLabel(date) {
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    weekday: "short",
    month: "short",
    day: "numeric",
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

function impactBarColor(impact) {
  if (impact === "outage") {
    return "var(--ds-bar-down)";
  }
  if (impact === "degraded") {
    return "var(--ds-bar-degraded)";
  }
  return "var(--ds-bar-ok)";
}

function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayOverlapsRange(dayStart, rangeStart, rangeEnd) {
  const dayEnd = new Date(dayStart);
  dayEnd.setHours(23, 59, 59, 999);
  if (rangeStart > dayEnd) {
    return false;
  }
  if (rangeEnd && rangeEnd < dayStart) {
    return false;
  }
  return true;
}

function buildThirtyDayHistory(incidents = [], outage = false) {
  const today = startOfLocalDay(new Date());
  const days = [];

  for (let offset = 29; offset >= 0; offset -= 1) {
    const day = new Date(today);
    day.setDate(today.getDate() - offset);

    let level = "ok";
    const dayIncidents = [];

    for (const incident of incidents) {
      if (!incident?.started_at) {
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

/** Last N months with incidents only, OpenAI-style month → day grouping (local TZ). */
function groupIncidentsByMonth(incidents = [], monthCount = INCIDENT_MONTHS) {
  const now = new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth() - (monthCount - 1), 1);
  const months = new Map();

  for (const incident of incidents) {
    if (!incident?.started_at) {
      continue;
    }
    const startedAt = new Date(incident.started_at);
    if (Number.isNaN(startedAt.getTime()) || startedAt < cutoff) {
      continue;
    }

    const monthKey = `${startedAt.getFullYear()}-${String(startedAt.getMonth() + 1).padStart(2, "0")}`;
    const dayKey = startOfLocalDay(startedAt).toISOString();

    if (!months.has(monthKey)) {
      months.set(monthKey, {
        key: monthKey,
        year: startedAt.getFullYear(),
        month: startedAt.getMonth(),
        label: formatMonthHeading(startedAt.getFullYear(), startedAt.getMonth()),
        days: new Map(),
      });
    }

    const month = months.get(monthKey);
    if (!month.days.has(dayKey)) {
      const dayDate = startOfLocalDay(startedAt);
      month.days.set(dayKey, {
        key: dayKey,
        date: dayDate,
        dayNumber: formatDayNumber(dayDate),
        weekday: formatWeekday(dayDate),
        incidents: [],
      });
    }
    month.days.get(dayKey).incidents.push(incident);
  }

  return [...months.values()]
    .map((month) => ({
      ...month,
      days: [...month.days.values()]
        .map((day) => ({
          ...day,
          incidents: [...day.incidents].sort(
            (a, b) => new Date(b.started_at || 0) - new Date(a.started_at || 0),
          ),
        }))
        .sort((a, b) => b.date - a.date),
    }))
    .filter((month) => month.days.length > 0)
    .sort((a, b) => b.year - a.year || b.month - a.month);
}

function useTheme() {
  const [theme, setTheme] = useState(() => {
    if (typeof document === "undefined") {
      return "dark";
    }
    return document.documentElement.dataset.theme === "light" ? "light" : "dark";
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "light" ? "#f7f7f5" : "#000000");
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggle = useCallback(() => {
    setTheme((current) => (current === "light" ? "dark" : "light"));
  }, []);

  return { theme, toggle };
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
        className="history-day-btn aspect-square min-h-[6px] w-full rounded-ss border outline-none transition duration-150 ease-out hover:z-10 hover:scale-125 focus-visible:z-10 focus-visible:scale-125"
        style={{
          background: levelColor[day.level],
          borderColor: "var(--ds-border)",
          opacity: day.level === "ok" ? 0.65 : 1,
        }}
        aria-label={`${day.label}: ${stateCopy}`}
      />
      {open && (
        <div
          role="tooltip"
          className="pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 z-30 w-max max-w-[200px] -translate-x-1/2 rounded-ss border px-[10px] py-[8px] shadow-lg"
          style={{
            borderColor: "var(--ds-border-soft)",
            background: "var(--ds-tooltip-bg)",
          }}
        >
          <p className="text-[12px] font-medium" style={{ color: "var(--ds-fg-80)" }}>
            {day.label}
          </p>
          <div className="mt-[4px] flex items-center gap-[6px]">
            <span
              className="inline-block h-[7px] w-[7px] rounded-ss"
              style={{ background: levelColor[day.level] }}
            />
            <p className="text-[12px]" style={{ color: levelColor[day.level] }}>
              {levelLabel[day.level]}
            </p>
          </div>
          <p className="mt-[4px] text-[11px]" style={{ color: "var(--ds-fg-45)" }}>
            {hasIncidents
              ? day.incidents.map((incident) => incident.title).join(" · ")
              : "No incidents"}
          </p>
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
    <div className="mt-[14px]">
      <div className="flex items-center justify-between gap-[10px]">
        <p className="text-[12px]" style={{ color: "var(--ds-fg-45)" }}>
          Last 30 days
        </p>
        <div className="flex items-center gap-[10px] text-[10px]" style={{ color: "var(--ds-fg-35)" }}>
          {["ok", "degraded", "down"].map((level) => (
            <span key={level} className="inline-flex items-center gap-[4px]">
              <span
                className="inline-block h-[7px] w-[7px] rounded-ss"
                style={{ background: levelColor[level] }}
              />
              {level === "ok" ? "OK" : level === "degraded" ? "Degraded" : "Outage"}
            </span>
          ))}
        </div>
      </div>
      <div
        className="mt-[8px] grid gap-[2px]"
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

function StatusDot({ status, size = 7 }) {
  const meta = statusMeta(status);
  return (
    <span
      className="pulse-dot inline-block rounded-full"
      style={{
        width: size,
        height: size,
        background: meta.color,
        boxShadow: `0 0 0 2px ${meta.bg}`,
      }}
      aria-hidden="true"
    />
  );
}

function ThemeIcon({ theme }) {
  // Show the mode you can switch to.
  if (theme === "light") {
    return (
      <svg viewBox="0 0 16 16" className="h-[14px] w-[14px]" aria-hidden="true" fill="currentColor">
        <path d="M9.3 1.4a6.4 6.4 0 1 0 5.3 9.7A5.1 5.1 0 0 1 9.3 1.4Z" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 16 16" className="h-[14px] w-[14px]" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M8 1.5v1.2M8 13.3v1.2M1.5 8h1.2M13.3 8h1.2M3.2 3.2l.85.85M12 12l.85.85M12.85 3.2 12 4.05M4.05 12l-.85.85" strokeLinecap="round" />
      <circle cx="8" cy="8" r="2.6" />
    </svg>
  );
}

function Header({ theme, onToggleTheme }) {
  return (
    <header
      className="sticky top-0 z-50 border-b backdrop-blur-sm"
      style={{ borderColor: "var(--ds-border)", background: "var(--ds-header-bg)" }}
    >
      <div className="mx-auto flex h-[44px] max-w-[48rem] items-center justify-between px-[16px]">
        <div className="flex items-center gap-[10px]">
          <a href="https://staysecure.sh" aria-label="StaySecure home">
            <img
              src="/assets/logo-w.svg"
              alt="StaySecure"
              className="logo-mark h-[18px] w-auto"
            />
          </a>
          <span style={{ color: "var(--ds-fg-25)" }} aria-hidden="true">
            |
          </span>
          <span className="text-[12px] font-medium" style={{ color: "var(--ds-fg-45)" }}>
            Status
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-ss border transition-opacity hover:opacity-80"
          style={{
            borderColor: "var(--ds-border)",
            color: "var(--ds-fg-55)",
            background: "var(--ds-lift)",
          }}
          aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
          title={theme === "light" ? "Dark mode" : "Light mode"}
        >
          <ThemeIcon theme={theme} />
        </button>
      </div>
    </header>
  );
}

function OverallBanner({ data, loading, error }) {
  if (loading && !data) {
    return (
      <section
        className="enter rounded-ss border p-[18px]"
        style={{ borderColor: "var(--ds-border)", background: "var(--ds-panel)" }}
      >
        <div className="h-[11px] w-[72px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
        <div className="mt-[10px] h-[24px] w-[200px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
      </section>
    );
  }

  if (error && !data) {
    return (
      <section
        className="enter rounded-ss border p-[18px]"
        style={{ borderColor: STATUS_META.down.border, background: STATUS_META.down.bg }}
      >
        <p className="text-[12px] font-medium" style={{ color: "var(--ds-fg-55)" }}>
          Status
        </p>
        <h1 className="mt-[6px] text-[22px] font-semibold tracking-tight sm:text-[28px]">
          Unable to reach health API
        </h1>
        <p className="mt-[8px] max-w-[32rem] text-[12px] leading-relaxed" style={{ color: "var(--ds-fg-55)" }}>
          {error}
        </p>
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
      className="enter rounded-ss border p-[18px]"
      style={{ borderColor: meta.border, background: meta.bg }}
    >
      <div className="flex flex-wrap items-center gap-[6px]">
        <StatusDot status={status} size={8} />
        <p className="text-[12px] font-medium" style={{ color: meta.color }}>
          {meta.label}
        </p>
      </div>
      <h1 className="mt-[8px] text-[22px] font-semibold leading-tight tracking-tight sm:text-[28px]">
        {headline}
      </h1>
      <p className="mt-[8px] text-[12px]" style={{ color: "var(--ds-fg-55)" }}>
        Last checked {formatCheckedAt(data?.checked_at)}
        {typeof data?.latency_ms === "number" ? ` · ${data.latency_ms.toFixed(1)} ms` : ""}
      </p>
      <HistoryStrip incidents={data?.incidents || []} outage={Boolean(data?.outage)} />
    </section>
  );
}

function VersionBadge({ version }) {
  return (
    <span
      className="rounded-ss border px-[6px] py-[2px] text-[10px] font-medium"
      style={{
        borderColor: "var(--ds-border)",
        background: "var(--ds-lift)",
        color: "var(--ds-fg-45)",
      }}
    >
      {version ? `v${version}` : "No version"}
    </span>
  );
}

function StatusRow({ title, subtitle, status, leading }) {
  const meta = statusMeta(status);
  return (
    <div className="flex items-center justify-between gap-[10px] py-[10px]">
      <div className="flex min-w-0 items-center gap-[10px]">
        {leading}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-[6px]">
            <p className="text-[13px] font-medium" style={{ color: "var(--ds-fg-80)" }}>
              {title}
            </p>
            {subtitle}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-[6px]">
        <StatusDot status={status} />
        <span className="text-[12px]" style={{ color: meta.color }}>
          {meta.label}
        </span>
      </div>
    </div>
  );
}

function ComponentList({ keys, components, loading }) {
  return (
    <div className="row-list mt-[12px] border-t" style={{ borderColor: "var(--ds-border)" }}>
      {loading
        ? keys.map((key) => (
            <div key={key} className="flex items-center justify-between gap-[10px] py-[10px]">
              <div className="h-[11px] w-[72px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
              <div className="h-[11px] w-[48px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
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
                    <span
                      className="rounded-ss border px-[6px] py-[2px] text-[10px] font-medium"
                      style={{
                        borderColor: "var(--ds-border)",
                        background: "var(--ds-lift)",
                        color: "var(--ds-fg-45)",
                      }}
                    >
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
    <section
      className="enter rounded-ss border p-[14px]"
      style={{ borderColor: "var(--ds-border)", background: "var(--ds-panel)" }}
    >
      <h2 className="text-[12px] font-semibold" style={{ color: "var(--ds-fg-80)" }}>
        Services
      </h2>
      <div className="row-list mt-[12px] border-t" style={{ borderColor: "var(--ds-border)" }}>
        {loading
          ? serviceKeys.map((key) => (
              <div key={key} className="flex items-center justify-between gap-[10px] py-[10px]">
                <div className="h-[11px] w-[72px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
                <div className="h-[11px] w-[48px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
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
                <div key={key} className="flex items-center justify-between gap-[10px] py-[10px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-[6px]">
                      <p className="text-[13px] font-medium" style={{ color: "var(--ds-fg-80)" }}>
                        {COMPONENT_LABELS[key] || key}
                      </p>
                      {latency ? (
                        <span
                          className="rounded-ss border px-[6px] py-[2px] text-[10px] font-medium"
                          style={{
                            borderColor: "var(--ds-border)",
                            background: "var(--ds-lift)",
                            color: "var(--ds-fg-45)",
                          }}
                        >
                          {latency}
                        </span>
                      ) : null}
                    </div>
                    {link ? (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-[3px] inline-block text-[11px] transition-opacity hover:opacity-80"
                        style={{ color: "var(--ds-fg-35)" }}
                      >
                        {link.label}
                      </a>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-[6px]">
                    <StatusDot status={component?.status || "down"} />
                    <span className="text-[12px]" style={{ color: meta.color }}>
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
    <section
      className="enter rounded-ss border p-[14px]"
      style={{ borderColor: "var(--ds-border)", background: "var(--ds-panel)" }}
    >
      <div className="flex items-center justify-between gap-[10px]">
        <h2 className="text-[12px] font-semibold" style={{ color: "var(--ds-fg-80)" }}>
          Platform
        </h2>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || refreshing}
          className="rounded-ss border px-[10px] py-[5px] text-[12px] transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
          style={{
            borderColor: "var(--ds-border)",
            background: "var(--ds-lift)",
            color: "var(--ds-fg-55)",
          }}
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
    <section
      className="enter rounded-ss border p-[14px]"
      style={{ borderColor: "var(--ds-border)", background: "var(--ds-panel)" }}
    >
      <div className="flex items-center justify-between gap-[10px]">
        <h2 className="text-[12px] font-semibold" style={{ color: "var(--ds-fg-80)" }}>
          Agents
        </h2>
        <div className="flex items-center gap-[6px]">
          <StatusDot status={status} />
          <span className="text-[12px]" style={{ color: meta.color }}>
            {meta.label}
          </span>
        </div>
      </div>
      <div className="row-list mt-[12px] border-t" style={{ borderColor: "var(--ds-border)" }}>
        {agents.length === 0 ? (
          <p className="py-[10px] text-[12px]" style={{ color: "var(--ds-fg-45)" }}>
            No agents reported.
          </p>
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
                      width="18"
                      height="18"
                      className="agent-mark h-[18px] w-[18px] shrink-0 object-contain"
                    />
                  ) : (
                    <span
                      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-ss border text-[10px]"
                      style={{
                        borderColor: "var(--ds-border)",
                        background: "var(--ds-lift)",
                        color: "var(--ds-fg-45)",
                      }}
                    >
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

function IncidentUpdateRow({ update }) {
  const labelColor =
    update.tone === "resolved"
      ? "var(--ds-ok)"
      : update.tone === "active"
        ? "var(--ds-degraded)"
        : "var(--ds-fg-80)";

  return (
    <div className="grid gap-[4px] py-[8px] sm:grid-cols-[100px_minmax(0,1fr)] sm:gap-[14px]">
      <div className="flex items-baseline justify-between gap-[8px] sm:block">
        <p className="text-[12px] font-semibold" style={{ color: labelColor }}>
          {update.label}
        </p>
        <p className="text-[11px] tabular-nums" style={{ color: "var(--ds-fg-35)" }}>
          {formatLocalTime(update.at)}
        </p>
      </div>
      <p className="text-[12px] leading-relaxed" style={{ color: "var(--ds-fg-55)" }}>
        {update.body}
      </p>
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
  const bar = impactBarColor(incident.impact);

  return (
    <article className="min-w-0">
      <div className="flex gap-[10px]">
        <span className="mt-[3px] w-[3px] shrink-0 rounded-full" style={{ background: bar }} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-[10px]">
            <h3 className="text-[13px] font-semibold leading-snug" style={{ color: "var(--ds-fg-90)" }}>
              {incident.title}
            </h3>
            <p className="shrink-0 text-[11px] tabular-nums" style={{ color: "var(--ds-fg-35)" }}>
              {formatLocalTime(incident.started_at)}
            </p>
          </div>
          <p className="mt-[3px] text-[11px]" style={{ color: "var(--ds-fg-35)" }}>
            {metaParts.join(" · ")}
          </p>
          <div className="row-list mt-[4px]">
            {updates.map((update) => (
              <IncidentUpdateRow key={update.id} update={update} />
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}

function IncidentsPanel({ incidents = [], outage }) {
  const months = useMemo(() => groupIncidentsByMonth(incidents), [incidents]);

  return (
    <section
      className="enter rounded-ss border p-[14px]"
      style={{ borderColor: "var(--ds-border)", background: "var(--ds-panel)" }}
    >
      <div className="flex items-center justify-between gap-[10px]">
        <h2 className="text-[12px] font-semibold" style={{ color: "var(--ds-fg-80)" }}>
          Incidents
        </h2>
        {outage && (
          <span className="text-[12px] font-medium" style={{ color: "var(--ds-down)" }}>
            Outage declared
          </span>
        )}
      </div>

      {months.length === 0 ? (
        <p className="mt-[14px] border-t pt-[14px] text-[12px]" style={{ borderColor: "var(--ds-border)", color: "var(--ds-fg-45)" }}>
          No incidents in the last {INCIDENT_MONTHS} months.
        </p>
      ) : (
        <div className="mt-[14px] space-y-[22px] border-t pt-[14px]" style={{ borderColor: "var(--ds-border)" }}>
          {months.map((month) => (
            <div key={month.key}>
              <h3 className="text-[15px] font-semibold tracking-tight" style={{ color: "var(--ds-fg-90)" }}>
                {month.label}
              </h3>
              <div className="mt-[10px] space-y-[14px]">
                {month.days.map((day) => (
                  <div
                    key={day.key}
                    className="grid gap-[10px] border-t pt-[12px] sm:grid-cols-[52px_minmax(0,1fr)] sm:gap-[16px]"
                    style={{ borderColor: "var(--ds-border)" }}
                  >
                    <div className="leading-none">
                      <p className="text-[18px] font-semibold tabular-nums" style={{ color: "var(--ds-fg-90)" }}>
                        {day.dayNumber}
                      </p>
                      <p className="mt-[3px] text-[11px]" style={{ color: "var(--ds-fg-35)" }}>
                        {day.weekday}
                      </p>
                    </div>
                    <div className="min-w-0 space-y-[14px]">
                      {day.incidents.map((incident) => (
                        <IncidentCard key={incident.id} incident={incident} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Footer() {
  return (
    <footer className="mt-[34px] border-t py-[22px]" style={{ borderColor: "var(--ds-border)" }}>
      <div className="mx-auto flex max-w-[48rem] flex-col items-center gap-[8px] px-[16px] text-center">
        <a
          href="/llms.txt"
          className="text-[12px] font-medium transition-opacity hover:opacity-80"
          style={{ color: "var(--ds-fg-55)" }}
        >
          For agents
        </a>
        <p className="text-[12px]" style={{ color: "var(--ds-fg-35)" }}>
          © 2026 StaySecure. made with thinking and coffee ☕
        </p>
      </div>
    </footer>
  );
}

export default function App() {
  const { theme, toggle } = useTheme();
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
    <div className="relative z-10 min-h-screen" style={{ color: "var(--ds-fg)" }}>
      <Header theme={theme} onToggleTheme={toggle} />
      <main className="mx-auto max-w-[48rem] px-[16px] py-[22px] sm:py-[28px]">
        <OverallBanner data={data} loading={loading} error={error} />

        <div className="mt-[14px]">
          <ServicesPanel components={components} loading={loading && !data} />
        </div>

        <div className="mt-[10px]">
          <PlatformPanel
            components={components}
            loading={loading && !data}
            refreshing={refreshing}
            onRefresh={() => load(true)}
          />
        </div>

        <div className="mt-[10px]">
          {loading && !data ? (
            <div
              className="rounded-ss border p-[14px]"
              style={{ borderColor: "var(--ds-border)", background: "var(--ds-panel)" }}
            >
              <div className="h-[11px] w-[48px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
            </div>
          ) : (
            <AgentsPanel agentsComponent={components.agents} />
          )}
        </div>

        <div className="mt-[10px]">
          {loading && !data ? (
            <div
              className="rounded-ss border p-[14px]"
              style={{ borderColor: "var(--ds-border)", background: "var(--ds-panel)" }}
            >
              <div className="h-[11px] w-[72px] animate-pulse rounded-ss" style={{ background: "var(--ds-lift)" }} />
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
