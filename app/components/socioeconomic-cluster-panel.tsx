"use client";

import { useState } from "react";
import {
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Symbols,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { ExternalLink, Eye, EyeOff, LayoutGrid } from "lucide-react";
import { InfoTip } from "@/app/components/info-tip";
import { AXIS, TOOLTIP } from "@/app/components/insights-shared";
import raw from "@/lib/data/socioeconomic-clusters.json";

/**
 * Countries grouped by k-means over the socio-economic profile indicators.
 *
 * The clustering is NOT computed here. It is computed offline by
 * scripts/kmeans_socioeconomic_clusters.py (scikit-learn) and committed as
 * lib/data/socioeconomic-clusters.json — the same build-time-cache pattern as
 * country-profiles.json. The page therefore cannot drift from what the script
 * measured, needs no Python on the server, and re-renders identically every
 * time. Re-run the script to refresh it.
 *
 * ## What the script decided, and what it left alone
 *
 *   - features: 16 of the 21 profile indicators, by two mechanical rules (drop
 *     raw counts; keep one column per construct). Not hand-picked.
 *   - k: the elbow of the inertia curve. Not chosen for tidiness.
 *   - names: each is a RULE over the cluster centre, in standard deviations from
 *     the all-country mean, and a cluster only gets a name if its centre meets
 *     the rule. The evidence is printed beside every name below so a reader can
 *     check it rather than trust it.
 *
 * ## Why the scatter sits behind a toggle
 *
 * The scatter is drawn on the first two principal components, which are
 * BLENDS of all 16 indicators and between them carry about half the variance.
 * It is the honest picture of the geometry, but it is not where a reader should
 * start: the named groups and their numbers are. So the groups are the default
 * view and the scatter is one click away, not the other way round.
 */

type Point = {
  country: string;
  cluster: number;
  pc1: number;
  pc2: number;
  silhouette: number | null;
  values: Record<string, number | null>;
};
type Cluster = {
  id: number;
  size: number;
  members: string[];
  name: string;
  evidence: { feature: string; z: number }[];
  centre: Record<string, number>;
  centreZ: Record<string, number>;
  meanSilhouette: number | null;
};
type ClusterData = {
  generatedAt: string;
  generatedBy: string;
  source: { title: string; caveat: string };
  method: {
    k: number;
    silhouetteAtK: number | null;
    silhouettePeakK: number;
    silhouettePeak: number | null;
  };
  features: { id: string; label: string }[];
  overallMean: Record<string, number>;
  nameWarnings: string[];
  droppedCountries: string[];
  pca: {
    explained: number[];
    pc1: { feature: string; weight: number }[];
    pc2: { feature: string; weight: number }[];
  };
  influence: { feature: string; score: number }[];
  clusters: Cluster[];
  points: Point[];
};

const DATA = raw as unknown as ClusterData;
const LABEL = new Map(DATA.features.map((f) => [f.id, f.label]));
/**
 * The label as it reads inside a sentence. The source labels carry a unit
 * ("Literacy %"), and so do the formatted values, so used verbatim a line reads
 * "Literacy % 54.7%". Prose drops the label's trailing unit; the value keeps it.
 */
const prose = (id: string) => (LABEL.get(id) ?? id).replace(/\s*%$/, "");

/**
 * Colour and shape follow the cluster's NAME, never its number. k-means numbers
 * are arbitrary and can reorder on any rerun; keying the palette to them would
 * repaint every group the next time the script ran. "Near the Average" takes the
 * neutral, so the colour says the same thing the name does.
 */
const STYLE_BY_NAME: Record<string, { colour: string; shape: SymbolShape }> = {
  "Strong Health, Low Poverty": { colour: "var(--cluster-1)", shape: "circle" },
  "Higher Income, Urban": { colour: "var(--cluster-2)", shape: "square" },
  "High Fertility, Low Literacy": { colour: "var(--cluster-3)", shape: "triangle" },
  "Net Emigration, Slow Growth": { colour: "var(--cluster-4)", shape: "diamond" },
  "Near the Average": { colour: "var(--cluster-5)", shape: "star" },
};
type SymbolShape = "circle" | "square" | "triangle" | "diamond" | "star";
const FALLBACK_SHAPES: SymbolShape[] = ["circle", "square", "triangle", "diamond", "star"];

function styleFor(c: Cluster) {
  return (
    STYLE_BY_NAME[c.name] ?? {
      colour: `var(--cluster-${(c.id % 5) + 1})`,
      shape: FALLBACK_SHAPES[c.id % FALLBACK_SHAPES.length],
    }
  );
}

/** Units for reading a centre value back in plain terms. */
const FORMAT: Record<string, (v: number) => string> = {
  unemploymentPct: (v) => `${v.toFixed(1)}%`,
  belowPovertyPct: (v) => `${v.toFixed(1)}%`,
  literacyPct: (v) => `${v.toFixed(1)}%`,
  gdpPerCapitaPpp: (v) => `$${Math.round(v).toLocaleString()}`,
  gdpGrowth2021: (v) => `${v.toFixed(1)}%`,
  growthRate: (v) => `${v.toFixed(2)}% a year`,
  urbanPct: (v) => `${v.toFixed(0)}%`,
  densitySqMi: (v) => `${Math.round(v)} /mi²`,
  lifeExpectancy: (v) => `${v.toFixed(1)} years`,
  infantMortality: (v) => `${v.toFixed(1)} per 1,000`,
  maternalMortality: (v) => `${Math.round(v)} per 100,000`,
  physiciansPer1000: (v) => `${v.toFixed(2)} per 1,000`,
  birthRate: (v) => `${v.toFixed(1)} per 1,000`,
  deathRate: (v) => `${v.toFixed(1)} per 1,000`,
  fertilityRate: (v) => `${v.toFixed(1)} births`,
  netMigration: (v) => `${v.toFixed(1)} per 1,000`,
};
const fmt = (feature: string, v: number | null | undefined) =>
  v === null || v === undefined ? "—" : (FORMAT[feature] ?? ((x: number) => x.toFixed(2)))(v);

/** Points with a negative silhouette sit closer, on average, to another cluster. */
const isMisfit = (p: Point) => p.silhouette !== null && p.silhouette < 0;

/** "higher birth rate, higher infant mortality" — the two heaviest loadings, signed. */
function axisMeaning(loadings: { feature: string; weight: number }[]) {
  return loadings
    .slice(0, 2)
    .map((l) => `${l.weight >= 0 ? "higher" : "lower"} ${prose(l.feature).toLowerCase()}`)
    .join(", ");
}

function LegendMark({ colour, shape }: { colour: string; shape: SymbolShape }) {
  return (
    <svg width="12" height="12" aria-hidden="true" className="shrink-0">
      <Symbols cx={6} cy={6} type={shape} size={56} fill={colour} />
    </svg>
  );
}

export function SocioeconomicClusterPanel({ selected }: { selected: string | null }) {
  const [showScatter, setShowScatter] = useState(false);
  const { clusters, points, method, pca } = DATA;

  // Cluster centres in PC space. PCA is linear, so the mean of the members'
  // projections IS the projection of their mean — exact, not an approximation.
  const centres = clusters.map((c) => {
    const mine = points.filter((p) => p.cluster === c.id);
    return {
      id: c.id,
      pc1: mine.reduce((s, p) => s + p.pc1, 0) / Math.max(1, mine.length),
      pc2: mine.reduce((s, p) => s + p.pc2, 0) / Math.max(1, mine.length),
      name: c.name,
      size: c.size,
    };
  });
  const misfits = points.filter(isMisfit).map((p) => p.country);
  const generated = DATA.generatedAt.slice(0, 10);
  const leastInfluential = DATA.influence[DATA.influence.length - 1];

  return (
    <section className="dashboard-card p-5">
      <div className="mb-1 flex flex-wrap items-start justify-between gap-3">
        <h2 className="flex items-center gap-1 font-heading text-sm font-bold text-slate-900">
          Countries grouped by socio-economic profile
          <InfoTip label="About this grouping" align="left">
            k-means clustering over {DATA.features.length} socio-economic indicators from the
            country profiles, standardised so no single measure dominates. k = {method.k} was
            chosen by the elbow of the inertia curve. Group names are rules over each cluster&apos;s
            centre — a group is only named if its centre meets the rule — and the evidence is shown
            under every name. Computed offline by a Python script and committed, so the page always
            shows exactly what the script measured.
          </InfoTip>
        </h2>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setShowScatter((v) => !v)}
            aria-expanded={showScatter}
            aria-controls="socio-cluster-scatter"
            title={showScatter ? "Hide scatter plot" : "Show scatter plot"}
            className={`inline-flex items-center gap-1.5 border border-(--hair) px-2.5 py-1 text-[11px] font-medium transition hover:bg-(--hover) hover:text-slate-900 ${
              showScatter ? "bg-(--hover) text-slate-900" : "text-slate-600"
            }`}
          >
            {showScatter ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {showScatter ? "Hide scatter" : "Scatter"}
          </button>
          {/* A plain anchor: the target is a static file in public/, not a route. */}
          <a
            href="/cluster-skills.html"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 border border-(--hair) px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-(--hover) hover:text-slate-900"
          >
            <LayoutGrid className="h-3 w-3" aria-hidden="true" />
            Skills by cluster
            <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </div>
      </div>

      <p className="mb-4 text-xs text-slate-500">
        {points.length} countries, {DATA.features.length} indicators, k-means with k = {method.k}{" "}
        chosen by the elbow method. Names describe each group&apos;s centre against the all-country
        average.
      </p>

      {showScatter && (
        <div id="socio-cluster-scatter" className="mb-5 border border-(--hair) p-3">
          <p className="mb-2 text-[11px] text-slate-500">
            Each point is a country, placed on the two principal components — blends of all{" "}
            {DATA.features.length} indicators that together carry{" "}
            {Math.round((pca.explained[0] + pca.explained[1]) * 100)}% of the variation. Crosses are
            group centres; hollow markers are countries sitting closer to another group than their
            own.
          </p>
          <div className="h-105">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart accessibilityLayer margin={{ top: 8, right: 20, bottom: 38, left: 8 }}>
                <CartesianGrid stroke="var(--hair)" strokeDasharray="2 4" />
                <XAxis
                  type="number"
                  dataKey="pc1"
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => Number(v).toFixed(0)}
                  label={{
                    value: `PC1 · ${(pca.explained[0] * 100).toFixed(0)}% — right = ${axisMeaning(pca.pc1)}`,
                    position: "insideBottom",
                    offset: -22,
                    style: AXIS,
                  }}
                />
                <YAxis
                  type="number"
                  dataKey="pc2"
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  tickFormatter={(v) => Number(v).toFixed(0)}
                  label={{
                    value: `PC2 · ${(pca.explained[1] * 100).toFixed(0)}% — up = ${axisMeaning(pca.pc2)}`,
                    angle: -90,
                    position: "insideLeft",
                    style: { ...AXIS, textAnchor: "middle" },
                  }}
                />
                <ZAxis range={[90, 90]} />
                <Tooltip
                  contentStyle={TOOLTIP}
                  cursor={{ stroke: "var(--hair)" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as Point | (typeof centres)[number];
                    // One tooltip serves every series, including the centres,
                    // which carry no country — narrow before reading fields.
                    if (!("country" in row)) {
                      return (
                        <div style={{ ...TOOLTIP, padding: "8px 10px" }}>
                          <div className="font-semibold">{row.name} — group centre</div>
                          <div style={{ opacity: 0.8 }}>{row.size} countries</div>
                        </div>
                      );
                    }
                    const cluster = clusters.find((c) => c.id === row.cluster);
                    return (
                      <div style={{ ...TOOLTIP, padding: "8px 10px" }}>
                        <div className="font-semibold">{row.country}</div>
                        <div>{cluster?.name}</div>
                        <div>Unemployment {fmt("unemploymentPct", row.values.unemploymentPct)}</div>
                        <div>Below poverty line {fmt("belowPovertyPct", row.values.belowPovertyPct)}</div>
                        <div>GDP per capita {fmt("gdpPerCapitaPpp", row.values.gdpPerCapitaPpp)}</div>
                        <div>Life expectancy {fmt("lifeExpectancy", row.values.lifeExpectancy)}</div>
                        {row.silhouette != null && (
                          <div style={{ opacity: 0.8 }}>
                            Fit to group {row.silhouette.toFixed(2)}
                            {row.silhouette < 0 ? " — closer to another group" : ""}
                          </div>
                        )}
                      </div>
                    );
                  }}
                />
                {clusters.map((c) => {
                  const { colour, shape } = styleFor(c);
                  const mine = points.filter((p) => p.cluster === c.id);
                  return (
                    <Scatter
                      key={c.id}
                      name={c.name}
                      data={mine}
                      shape={shape}
                      // No entry animation: it leaves the chart empty for a
                      // second, which is what a screenshot or print catches.
                      isAnimationActive={false}
                    >
                      {mine.map((p) => {
                        const dim = selected && p.country !== selected;
                        const misfit = isMisfit(p);
                        return (
                          <Cell
                            key={p.country}
                            fill={misfit ? "transparent" : colour}
                            stroke={colour}
                            strokeWidth={misfit ? 1.6 : 0.5}
                            fillOpacity={dim ? 0.2 : 0.9}
                            strokeOpacity={dim ? 0.3 : 1}
                          />
                        );
                      })}
                    </Scatter>
                  );
                })}
                <Scatter data={centres} shape="cross" isAnimationActive={false}>
                  {centres.map((c) => {
                    const cluster = clusters.find((x) => x.id === c.id) as Cluster;
                    return <Cell key={c.id} fill={styleFor(cluster).colour} fillOpacity={0.95} />;
                  })}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {clusters
          .slice()
          .sort((a, b) => b.size - a.size)
          .map((c) => {
            const { colour, shape } = styleFor(c);
            const memberPoints = points.filter((p) => p.cluster === c.id);
            return (
              <div key={c.id} className="border border-(--hair) p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="flex items-center gap-2 font-heading text-[15px] font-bold text-slate-900">
                    <LegendMark colour={colour} shape={shape} />
                    {c.name}
                  </h3>
                  <span className="shrink-0 text-[11px] text-slate-500">{c.size} countries</span>
                </div>

                <ul className="mt-2 space-y-0.5 text-[11px] text-slate-600">
                  {c.evidence.length === 0 && <li>No rule matched this group&apos;s centre.</li>}
                  {c.evidence.map((e) =>
                    e.feature === "__max_abs_z__" ? (
                      <li key={e.feature}>
                        Every indicator within {Math.abs(e.z).toFixed(1)} standard deviations of the
                        all-country average.
                      </li>
                    ) : (
                      <li key={e.feature}>
                        {prose(e.feature)}{" "}
                        <strong className="text-slate-900">{fmt(e.feature, c.centre[e.feature])}</strong>{" "}
                        <span className="text-slate-500">
                          against an average of {fmt(e.feature, DATA.overallMean[e.feature])}
                        </span>
                      </li>
                    ),
                  )}
                </ul>

                <p className="mt-2 text-[11px] leading-relaxed">
                  {memberPoints
                    .slice()
                    .sort((a, b) => a.country.localeCompare(b.country))
                    .map((p, i) => {
                      const misfit = isMisfit(p);
                      const isSelected = selected === p.country;
                      return (
                        <span key={p.country}>
                          {i > 0 && <span className="text-slate-500">, </span>}
                          <span
                            className={
                              isSelected
                                ? "font-semibold text-slate-900 underline"
                                : misfit
                                  ? "italic text-slate-500"
                                  : "text-slate-700"
                            }
                            title={misfit ? `${p.country} sits closer to another group than this one` : undefined}
                          >
                            {p.country}
                            {misfit && (
                              <span className="not-italic" aria-hidden="true">
                                °
                              </span>
                            )}
                          </span>
                        </span>
                      );
                    })}
                </p>
              </div>
            );
          })}
      </div>

      <p className="mt-4 text-[11px] text-slate-500">
        Read these as broad profiles, not sharp types. Separation is weak: the mean silhouette at k ={" "}
        {method.k} is {method.silhouetteAtK?.toFixed(2)} (it peaks at {method.silhouettePeak?.toFixed(2)} with
        k = {method.silhouettePeakK}).{" "}
        {misfits.length > 0 && (
          <>
            {misfits.length} countries, marked °, sit closer to another group than their own:{" "}
            {misfits.join(", ")}.{" "}
          </>
        )}
        The grouping is driven mostly by demographic measures — population growth, fertility, death
        rate — while {prose(leastInfluential.feature).toLowerCase()}{" "}
        has the least influence of all {DATA.features.length} indicators, so these are not
        labour-market groups. {DATA.droppedCountries.length} countries lack at least one indicator
        and are left out rather than estimated: {DATA.droppedCountries.join(", ")}. Source:{" "}
        {DATA.source.title}, which publishes no year for its values. Computed {generated} by{" "}
        <code>{DATA.generatedBy}</code>.
      </p>
    </section>
  );
}
