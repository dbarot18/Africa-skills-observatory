"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatInt } from "@/app/components/charts/shared";

/**
 * The copilot's chart layer.
 *
 * Two rules make this safe to show next to a generated answer:
 *
 *  1. The model never supplies data. It returns a SHAPE hint only
 *     (`suggestedChart`), and the series is read here out of the tool result the
 *     verifier already cleared. So a chart cannot plot a number that failed
 *     verification, and cannot plot a number no tool returned.
 *  2. It cannot mislead by omission. A chart with no axis labels or units misleads
 *     without containing a single false figure — which the numeric verifier would
 *     never catch — so the unit is mandatory and rendered, and the axis is always
 *     drawn from zero.
 *
 * Design decisions, per the project's dataviz conventions:
 *  - EVERY bar is the same hue. Colouring bars by their rank would double-encode
 *    length as colour and burn the only free channel on information the bar length
 *    already carries.
 *  - No legend. These are single-series charts; the title names the series.
 *  - Fewer than two points is NOT a chart. One bar is a statistic, so it renders
 *    as text and the chart is skipped.
 */

/** Validated against the light surface: lightness band, chroma floor, contrast >= 3:1. */
const SERIES = "var(--series)";
const GRID = "var(--grid)";
const AXIS_TEXT = "var(--ink-dim)";

export type ChartHint = "bar-skills" | "bar-employers" | "bar-countries" | "line-trend";

type Row = { label: string; value: number };

type EvidenceEntry = { id: string; tool: string; result: unknown };

/** Fewer than this and a chart says less than the sentence already did. */
const MIN_POINTS = 2;
const MAX_BARS = 8;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Pull the series out of the tool results, choosing the tool that matches the hint.
 * Returns null whenever the evidence does not actually contain a plottable series —
 * a hint alone is never enough to draw something.
 */
export function seriesFor(
  hint: ChartHint,
  evidence: EvidenceEntry[],
): { rows: Row[]; unit: string; axisLabel: string; sourceTool: string } | null {
  const find = (tool: string) => evidence.find((entry) => entry.tool === tool);

  if (hint === "bar-skills") {
    const result = asRecord(find("get_top_skills")?.result);
    const skills = Array.isArray(result?.skills) ? result!.skills : [];
    const rows = skills
      .map((raw) => {
        const row = asRecord(raw);
        const value = num(row?.mentions);
        return row && value !== null ? { label: String(row.name ?? ""), value } : null;
      })
      .filter((row): row is Row => row !== null && row.label !== "");
    return rows.length >= MIN_POINTS
      ? { rows: rows.slice(0, MAX_BARS), unit: "postings", axisLabel: "Mentions (postings)", sourceTool: "get_top_skills" }
      : null;
  }

  if (hint === "bar-employers") {
    const result = asRecord(find("get_employers")?.result);
    const employers = Array.isArray(result?.employers) ? result!.employers : [];
    const rows = employers
      .map((raw) => {
        const row = asRecord(raw);
        const value = num(row?.postings);
        return row && value !== null ? { label: String(row.employer ?? ""), value } : null;
      })
      .filter((row): row is Row => row !== null && row.label !== "");
    return rows.length >= MIN_POINTS
      ? { rows: rows.slice(0, MAX_BARS), unit: "postings", axisLabel: "Postings", sourceTool: "get_employers" }
      : null;
  }

  if (hint === "bar-countries") {
    const result = asRecord(find("get_scope")?.result);
    const countries = Array.isArray(result?.topCountries) ? result!.topCountries : [];
    const rows = countries
      .map((raw) => {
        const row = asRecord(raw);
        const value = num(row?.jobs);
        return row && value !== null ? { label: String(row.country ?? ""), value } : null;
      })
      .filter((row): row is Row => row !== null && row.label !== "");
    return rows.length >= MIN_POINTS
      ? { rows: rows.slice(0, MAX_BARS), unit: "postings", axisLabel: "Postings", sourceTool: "get_scope" }
      : null;
  }

  // line-trend: the weekly distinct-skill series the trend tool returns.
  const result = asRecord(find("get_skill_trend")?.result);
  const weekly = Array.isArray(result?.weeklyDistinctSkills) ? result!.weeklyDistinctSkills : [];
  const rows = weekly
    .map((raw) => {
      const row = asRecord(raw);
      const value = num(row?.value);
      // weekStart is a full ISO timestamp; take MM-DD only so eight labels fit.
      const week = String(row?.weekStart ?? "").slice(5, 10);
      return row && value !== null && week ? { label: week, value } : null;
    })
    .filter((row): row is Row => row !== null && row.label !== "");
  return rows.length >= MIN_POINTS
    ? { rows, unit: "skills", axisLabel: "Distinct skills per week", sourceTool: "get_skill_trend" }
    : null;
}

export function CopilotChart({
  hint,
  evidence,
}: {
  hint: ChartHint;
  evidence: EvidenceEntry[];
}) {
  const series = seriesFor(hint, evidence);
  // No plottable series, or too few points for a chart to add anything. The
  // figures already shown say it better.
  if (!series) return null;

  const isLine = hint === "line-trend";
  // Enough room per row for the label, capped so 8 bars stay compact in a panel.
  const height = isLine ? 150 : Math.max(90, series.rows.length * 26 + 34);

  return (
    <figure className="mt-2 rounded-lg border border-slate-200 bg-white p-2">
      <figcaption className="mb-1 px-0.5 text-[10px] font-medium text-slate-600">
        {series.axisLabel}
      </figcaption>

      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {isLine ? (
            <LineChart accessibilityLayer data={series.rows} margin={{ top: 4, right: 8, bottom: 2, left: -18 }}>
              <CartesianGrid stroke={GRID} strokeWidth={1} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 9, fill: AXIS_TEXT }}
                stroke={GRID}
                interval="preserveStartEnd"
              />
              <YAxis tick={{ fontSize: 9, fill: AXIS_TEXT }} stroke={GRID} width={38} />
              <Tooltip
                contentStyle={{ fontSize: 11, borderRadius: 8, border: `1px solid ${GRID}` }}
                formatter={(value) => [
                  `${formatInt(Number(value ?? 0))} ${series.unit}`,
                  series.axisLabel,
                ]}
                labelFormatter={(label) => `Week of ${label}`}
              />
              {/* 2px line, ≥8px markers with a surface ring so they stay legible. */}
              <Line
                type="monotone"
                dataKey="value"
                stroke={SERIES}
                strokeWidth={2}
                dot={{ r: 4, fill: SERIES, stroke: "var(--map-stroke)", strokeWidth: 2 }}
                activeDot={{ r: 5, fill: SERIES, stroke: "var(--map-stroke)", strokeWidth: 2 }}
              />
            </LineChart>
          ) : (
            <BarChart accessibilityLayer
              data={series.rows}
              layout="vertical"
              margin={{ top: 2, right: 30, bottom: 14, left: 2 }}
              // 2px of surface between adjacent bars does the separating.
              barCategoryGap={2}
            >
              <CartesianGrid stroke={GRID} strokeWidth={1} horizontal={false} />
              <XAxis
                type="number"
                // Always from zero: a truncated axis exaggerates differences
                // without containing a single false number.
                domain={[0, "dataMax"]}
                tick={{ fontSize: 9, fill: AXIS_TEXT }}
                stroke={GRID}
                label={{ value: series.unit, position: "insideBottom", offset: -8, fontSize: 9, fill: AXIS_TEXT }}
              />
              <YAxis
                type="category"
                dataKey="label"
                tick={{ fontSize: 9, fill: AXIS_TEXT }}
                stroke={GRID}
                width={92}
                interval={0}
              />
              <Tooltip
                contentStyle={{ fontSize: 11, borderRadius: 8, border: `1px solid ${GRID}` }}
                formatter={(value) => [
                  `${formatInt(Number(value ?? 0))} ${series.unit}`,
                  series.axisLabel,
                ]}
              />
              {/* One hue for every bar: rank is already encoded by length. */}
              <Bar
                dataKey="value"
                fill={SERIES}
                maxBarSize={16}
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>

      <figcaption className="mt-1 px-0.5 text-[10px] text-slate-400">
        Plotted from the <span className="font-mono">{series.sourceTool}</span> result — the same
        verified figures shown above.
      </figcaption>
    </figure>
  );
}
