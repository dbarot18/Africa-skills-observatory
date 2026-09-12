"use client";

import { useId } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Area, AreaChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChevronRight, TrendingDown, TrendingUp } from "lucide-react";
import type { WeeklyPoint } from "@/lib/analytics";

export function formatInt(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

export function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * Categorical series colour. The Industry design system runs one accent ramp
 * rather than four unrelated hues, and the design's own mix bar takes every
 * other step of it (ramp[6], [4], [2], [0]) so adjacent slices stay separable
 * against the ground. Same four categories, same order — only the hues move.
 *
 * CSS variables rather than hexes: SVG paint attributes accept var(), so the
 * charts re-colour with the theme toggle like the rest of the page. A hex here
 * would be the one thing that stayed dark on a light background.
 */
export const GAP_COLORS = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-4)"];

/** The accent, for single-series bars and lines. */
export const SERIES_COLOR = "var(--series)";

/** Square, hairline tooltip — the same surface as every other panel. */
export const TOOLTIP_STYLE = {
  borderRadius: 0,
  border: "1px solid var(--hair)",
  background: "var(--panel)",
  color: "var(--ink)",
  fontSize: 12,
} as const;

/** Axis tick ink — was slate-500 as a literal, which is now theme-dependent. */
export const AXIS_TICK_FILL = "var(--ink-dim)";

const MAP_POSITIONS: Record<string, { x: number; y: number }> = {
  Nigeria: { x: 42, y: 52 },
  Ghana: { x: 28, y: 54 },
  Kenya: { x: 72, y: 58 },
  Rwanda: { x: 68, y: 62 },
  Tanzania: { x: 74, y: 66 },
  "South Africa": { x: 58, y: 88 },
};

function formatWeekRange(weekStart: string, weekEnd: string) {
  const start = new Date(weekStart);
  // weekEnd is exclusive (start of the following week) — show the inclusive last day.
  const end = new Date(new Date(weekEnd).getTime() - 24 * 60 * 60 * 1000);
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  const startLabel = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const endLabel = end.toLocaleDateString(
    "en-US",
    sameMonth ? { day: "numeric", year: "numeric" } : { month: "short", day: "numeric", year: "numeric" },
  );
  return `${startLabel} – ${endLabel}`;
}

function SparklineTooltip({
  active,
  payload,
  formatValue = formatInt,
}: {
  active?: boolean;
  payload?: { payload: WeeklyPoint }[];
  formatValue?: (value: number) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  return (
    <div className="border border-[var(--hair)] bg-[var(--panel)] px-2.5 py-1.5 text-xs">
      <p className="font-heading text-[13px] text-slate-900">
        {formatWeekRange(point.weekStart, point.weekEnd)}
      </p>
      <p className="tabular text-[var(--accent-ink)]">{formatValue(point.value)}</p>
    </div>
  );
}

export function Sparkline({
  data,
  color,
  formatValue = formatInt,
}: {
  data: WeeklyPoint[];
  color: string;
  formatValue?: (value: number) => string;
}) {
  // The gradient id used to be derived from the colour, which only worked while
  // colours were hexes; `var(--series)` is not id-safe. useId also keeps two
  // sparklines on one page from sharing a def.
  const gradientId = `grad-${useId().replace(/:/g, "")}`;
  return (
    <div className="h-10 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Tooltip
            content={<SparklineTooltip formatValue={formatValue} />}
            cursor={{ stroke: color, strokeWidth: 1, strokeDasharray: "3 3" }}
            wrapperStyle={{ zIndex: 40, outline: "none" }}
            allowEscapeViewBox={{ x: false, y: true }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 3, fill: color, stroke: "var(--map-stroke)", strokeWidth: 1.5 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function KpiCard({
  title,
  value,
  caption,
  change,
  changeLabel,
  trend,
  invertTrend,
  icon: Icon,
  iconBg,
  sparkData,
  sparkFormat,
  href,
}: {
  title: string;
  value: string;
  caption?: string;
  change?: number | null;
  changeLabel?: string;
  trend?: "up" | "down";
  invertTrend?: boolean;
  icon: React.ElementType;
  iconBg: string;
  sparkColor: string;
  // Omitted when no real time series exists for the metric — the card then
  // renders without a sparkline rather than with a flat/fabricated one.
  sparkData?: WeeklyPoint[];
  sparkFormat?: (value: number) => string;
  href?: string;
}) {
  const hasTrend = trend !== undefined;
  const isPositive = invertTrend ? trend === "down" : trend === "up";
  // The design's KPI is label → figure → delta → sparkline → note, with no
  // coloured icon tile. `icon`/`iconBg` stay in the signature because a dozen
  // call sites pass them and they still carry meaning (the gap card's grey
  // means "no curriculum"); the glyph now sits dim beside the label, and the
  // tile colour is dropped rather than restated as a filled block the system
  // does not use.
  const card = (
    <article
      className={`dashboard-card flex h-full flex-col p-[var(--space-4)] ${
        href ? "transition hover:bg-[var(--hover)]" : ""
      }`}
    >
      <div className="flex items-center gap-2">
        <Icon
          className={`h-3.5 w-3.5 shrink-0 ${iconBg.startsWith("bg-slate") ? "text-slate-400" : "text-[var(--accent-ink)]"}`}
          strokeWidth={1.5}
        />
        <span className="ttl">{title}</span>
      </div>
      <p className="tabular mt-1.5 font-heading text-[34px] leading-none font-semibold text-slate-900">
        {value}
      </p>
      {hasTrend &&
        (change == null ? (
          <p
            className="mt-2 text-[11px] text-slate-400"
            title="Not enough prior-period data to compute change"
          >
            n/a
          </p>
        ) : (
          <div className="mt-2 flex items-baseline gap-1.5 text-xs text-slate-500">
            <b
              className={`flex items-center gap-1 font-heading text-sm font-semibold ${
                isPositive ? "text-[var(--accent-ink)]" : "text-slate-400"
              }`}
            >
              {trend === "up" ? (
                <TrendingUp className="h-3.5 w-3.5" />
              ) : (
                <TrendingDown className="h-3.5 w-3.5" />
              )}
              {Math.abs(change)}%
            </b>
            <span>{changeLabel}</span>
          </div>
        ))}
      {sparkData && (
        <div className="mt-[var(--space-3)]">
          {/* One accent for every sparkline. The per-card hues were decorative
              — nothing distinguishes these series by colour — and four bright
              hues is the one thing this system does not do. `sparkColor` is
              kept in the signature for call sites but no longer sets the ink. */}
          <Sparkline data={sparkData} color={SERIES_COLOR} formatValue={sparkFormat} />
        </div>
      )}
      {(caption ?? (!hasTrend && changeLabel)) && (
        <p className="mt-2 text-xs text-slate-500">{caption ?? changeLabel}</p>
      )}
    </article>
  );

  return href ? (
    <Link href={href} aria-label={`View ${title}`}>
      {card}
    </Link>
  ) : (
    card
  );
}

export function AfricaMap({
  countries,
}: {
  countries: { country: string; jobs: number; flag?: string }[];
}) {
  const maxJobs = Math.max(...countries.map((c) => c.jobs), 1);
  return (
    <div className="relative mx-auto h-56 w-full max-w-md">
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <ellipse cx="50" cy="52" rx="38" ry="42" fill="#e0f2fe" stroke="#bae6fd" strokeWidth="0.5" />
        {countries.map((item) => {
          const pos = MAP_POSITIONS[item.country];
          if (!pos) return null;
          const intensity = 0.35 + (item.jobs / maxJobs) * 0.65;
          const radius = 4 + (item.jobs / maxJobs) * 6;
          return (
            <g key={item.country}>
              <circle
                cx={pos.x}
                cy={pos.y}
                r={radius + 2}
                fill={`rgba(37, 99, 235, ${intensity * 0.3})`}
              />
              <circle
                cx={pos.x}
                cy={pos.y}
                r={radius}
                fill={`rgba(37, 99, 235, ${intensity})`}
                stroke="#1d4ed8"
                strokeWidth="0.5"
              />
              <title>
                {item.country}: {formatInt(item.jobs)} jobs
              </title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function DataSourceBadge({ sources }: { sources: { source: string; _count: { source: number } }[] }) {
  const searchParams = useSearchParams();
  if (sources.length === 0) return null;

  return (
    // The design's source strip: one bordered bar of divided cells, not a row
    // of floating pills.
    <div className="flex flex-wrap items-stretch border border-[var(--hair)]">
      {sources.map((s) => {
        const params = new URLSearchParams();
        const country = searchParams.get("country");
        if (country) params.set("country", country);
        params.set("source", s.source);

        return (
          <Link
            key={s.source}
            href={`/jobs?${params.toString()}`}
            title={`View all ${s.source} job postings`}
            className="group flex items-baseline gap-[7px] whitespace-nowrap border-l border-[var(--hair)] px-[var(--space-4)] py-[9px] text-[13px] text-slate-500 transition first:border-l-0 hover:bg-[var(--hover)] hover:text-slate-900"
          >
            <span>{s.source}</span>
            <b className="tabular font-heading text-[15px] font-semibold text-slate-900">
              {formatInt(s._count.source)}
            </b>
            <ChevronRight className="h-3 w-3 transition group-hover:translate-x-0.5" />
          </Link>
        );
      })}
      <Link
        href="/sources#job-boards"
        className="ml-auto flex items-center border-l border-[var(--hair)] px-[var(--space-4)] py-[9px] text-[13px] text-[var(--accent-ink)] transition hover:bg-[var(--hover)]"
      >
        All data sources →
      </Link>
    </div>
  );
}
