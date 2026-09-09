"use client";

import { useEffect, useMemo, useState } from "react";
import { geoGraticule, geoMercator, geoPath } from "d3-geo";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowLeft, Layers, MapPin, X } from "lucide-react";
import type { DashboardData } from "@/lib/dashboard-data";
import type { AtlasLayer } from "@/lib/atlas-layers";
import type { AtlasIndicators, CountryProfile, ProfileSource } from "@/lib/country-profiles";
import { CountryProfileCard } from "@/app/components/country-profile";
import { useCountrySelection } from "@/lib/use-country-selection";
import { InfoTip } from "@/app/components/info-tip";
import { formatInt } from "@/app/components/charts/shared";

/**
 * Spatial Atlas — an explorable map where clicking a region opens everything
 * known about it.
 *
 * Deliberately NOT an embedded ArcGIS web map. An iframe is a sealed
 * cross-origin box: its popups can only show Esri's own attributes, and clicks
 * inside it cannot be read out. That makes the one thing worth building here —
 * a region panel combining a GIS layer with job-posting demand and education
 * attainment — impossible. Rendering the polygons ourselves costs a projection
 * call and buys the whole interaction.
 *
 * Layers ingested from ArcGIS drop in as another entry in LAYERS once supplied;
 * everything below already works against them because they are all just
 * "a value per shapeName".
 */

/** Declared locally, as app/components/attainment-map.tsx does — no @types/geojson dependency. */
type GeoFeature = {
  type: "Feature";
  properties: { shapeName?: string; name?: string };
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
};

/** geoBoundaries uses shapeName; a couple of older files carry name instead. */
const regionName = (f: GeoFeature) => f.properties.shapeName ?? f.properties.name ?? "";

/**
 * Header for the drilled-in country view, carrying the only way back out.
 *
 * Clicking a country on the Africa map replaces the continent with this country's
 * regions, and until this existed nothing on the page reversed that: the country
 * lives in `?country=`, so the view had changed without any control offering to
 * change it back. The browser Back button worked by accident of the URL, which is
 * not an affordance anyone can see.
 *
 * `clear()` rather than local state, for the reason `useCountrySelection` gives:
 * the selection is the URL, and every panel on the page has to move together.
 * Mirrors the "Back to Africa" control in app/components/africa-choropleth-map.tsx
 * so the same gesture looks the same in both maps.
 *
 * Sits inside the map card, at its top-right, rather than above the layer
 * switcher: the map is the thing the click drilled into, so it is where a reader
 * looks to get back out.
 */
function RegionalViewHeader({ country, onBack }: { country: string; onBack: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
          Regional view
        </p>
        <h3 className="text-sm font-semibold text-slate-900">{country}</h3>
      </div>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Africa
      </button>
    </div>
  );
}

/** Sequential ramp, light to dark. One hue: these are magnitudes of one thing. */
const RAMP = ["#dbeafe", "#bfdbfe", "#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1d4ed8"];
const NO_DATA = "#e2e8f0";

/** 10-degree lat/long grid behind the continent, so the ocean gaps read as a map. */
const GRATICULE = geoGraticule().step([10, 10])();

type LayerDef = {
  id: string;
  label: string;
  unit: string;
  /** shapeName -> value. Absent key means no data, which is never drawn as zero. */
  values: Map<string, number>;
  note: string;
};

export function AtlasContent({
  data,
  layers,
  country,
  profile,
  profileSource,
  flag,
  indicators,
}: {
  data: DashboardData;
  layers: AtlasLayer[];
  country: string;
  profile: CountryProfile | null;
  profileSource: ProfileSource;
  flag: string;
  indicators: Record<string, AtlasIndicators>;
}) {
  const regional = data.regionalJobs;
  const attainment = data.attainment.country;
  const geoPathUrl = regional?.geoJsonPath ?? attainment?.geoJsonPath ?? null;

  // Cached per boundary path, as app/components/attainment-map.tsx does. Loading
  // is DERIVED from "this path has no entry yet" rather than held in its own
  // state, so the effect never calls setState synchronously.
  const [loadedGeo, setLoadedGeo] = useState<Record<string, GeoFeature[]>>({});
  const geo = geoPathUrl ? (loadedGeo[geoPathUrl] ?? []) : [];
  const loading = Boolean(geoPathUrl) && loadedGeo[geoPathUrl!] === undefined;

  const [activeLayer, setActiveLayer] = useState<string>("postings");
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  // Returns the page to the continent view. The country is the `?country=` param,
  // so this resets every panel at once rather than just this map.
  const { clear: backToAfrica } = useCountrySelection();

  useEffect(() => {
    // No synchronous setState here: with no boundary file the component returns
    // an empty state before the map renders, so stale features are never drawn
    // and clearing them would only cause an extra render pass.
    if (!geoPathUrl || loadedGeo[geoPathUrl] !== undefined) return;
    let cancelled = false;
    fetch(geoPathUrl)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((fc: { features: GeoFeature[] }) => {
        if (!cancelled) setLoadedGeo((prev) => ({ ...prev, [geoPathUrl]: fc.features ?? [] }));
      })
      .catch(() => {
        // Record the failure as an empty result so the fetch is not retried in a
        // loop and the UI can say the boundaries could not be loaded.
        if (!cancelled) setLoadedGeo((prev) => ({ ...prev, [geoPathUrl]: [] }));
      });
    return () => {
      cancelled = true;
    };
  }, [geoPathUrl, loadedGeo]);

  // Selection is reset on a country change by remounting: the page renders this
  // component with key={country}. Doing it with a setState effect instead would
  // render one frame of the new country still showing the old region's panel.

  const availableLayers: LayerDef[] = useMemo(() => {
    const out: LayerDef[] = [];
    if (regional) {
      out.push({
        id: "postings",
        label: "Job postings",
        unit: "postings",
        values: new Map(regional.regions.map((r) => [r.name, r.jobs])),
        note: `${formatInt(regional.mappedJobs)} of ${formatInt(regional.totalJobs)} postings placed to a region.`,
      });
    }
    if (attainment) {
      out.push({
        id: "attainment",
        label: "Secondary+ education",
        unit: "% of population 6+",
        values: new Map(attainment.regions.map((r) => [r.shapeName, r.value])),
        note: `${attainment.source} ${attainment.surveyYear}. Regions with no surveyed value are grey, never zero.`,
      });
      // Only offered where the survey actually published it — an empty layer
      // button would look like the data was there and every region scored zero.
      const withMedian = attainment.regions.filter((r) => r.medianYears !== undefined);
      if (withMedian.length > 0) {
        out.push({
          id: "medianYears",
          label: "Median years of schooling",
          unit: "years",
          values: new Map(withMedian.map((r) => [r.shapeName, r.medianYears as number])),
          note:
            `${attainment.source} ${attainment.surveyYear}. Median years of education completed, ` +
            `population aged 6+. Separates regions that the secondary-or-higher rate flattens together.`,
        });
      }
    }
    return out;
  }, [regional, attainment]);

  const layer = availableLayers.find((l) => l.id === activeLayer) ?? availableLayers[0];

  const { pathGen, scale } = useMemo(() => {
    if (geo.length === 0 || !layer) return { pathGen: null, scale: null };
    const projection = geoMercator().fitExtent(
      [
        [8, 8],
        [592, 392],
      ],
      { type: "FeatureCollection", features: geo },
    );
    // QUANTILE bins, not equal-interval. Posting demand is extremely skewed —
    // Lagos alone holds ~70% of Nigeria's placed postings — so slicing the raw
    // range evenly paints one region dark and leaves all 36 others visually
    // identical, which is a map that shows nothing. Ranking into equal-sized
    // groups restores the variation between the other regions. Magnitude is not
    // lost: the exact value is in the tooltip and the detail panel, and the
    // legend says these are ranked groups rather than fixed intervals.
    const sorted = [...layer.values.values()].sort((a, b) => a - b);
    const thresholds = sorted.length
      ? RAMP.slice(1).map((_, i) => sorted[Math.floor(((i + 1) / RAMP.length) * sorted.length)] ?? Infinity)
      : [];
    return {
      pathGen: geoPath(projection),
      scale: (v: number | undefined) => {
        if (v === undefined) return NO_DATA;
        let bin = 0;
        while (bin < thresholds.length && v >= thresholds[bin]) bin += 1;
        return RAMP[Math.min(bin, RAMP.length - 1)];
      },
    };
  }, [geo, layer]);

  const selectedRegion = selected;
  const detail = useMemo(() => {
    if (!selectedRegion) return null;
    const postings = regional?.regions.find((r) => r.name === selectedRegion);
    const att = attainment?.regions.find((r) => r.shapeName === selectedRegion);
    const rank = regional
      ? [...regional.regions].sort((a, b) => b.jobs - a.jobs).findIndex((r) => r.name === selectedRegion) + 1
      : 0;
    return { postings, att, rank, totalRegions: regional?.regions.length ?? 0 };
  }, [selectedRegion, regional, attainment]);

  const topRegions = useMemo(
    () =>
      (regional?.regions ?? [])
        .slice()
        .sort((a, b) => b.jobs - a.jobs)
        .slice(0, 10)
        .map((r) => ({ name: r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name, full: r.name, jobs: r.jobs })),
    [regional],
  );

  /* ── No country selected: the whole continent ── */
  if (country === "All Countries") {
    return <AfricaView data={data} indicators={indicators} />;
  }

  if (!geoPathUrl) {
    // No region map, but the country profile is independent of boundaries and is
    // most of the value on this page — show it rather than an empty page.
    return (
      <div className="space-y-4">
        {/* Especially needed here: with no map drawn, this branch would otherwise
            offer nothing at all to click back out with. */}
        <RegionalViewHeader country={country} onBack={backToAfrica} />
        <EmptyShell
          title={`No administrative boundaries built for ${country}`}
          body={`Nothing is drawn rather than showing ${country} as a single undifferentiated shape. Regional boundaries come from geoBoundaries and are cached per country at build time; the country profile below does not depend on them.`}
          showSlot={false}
        />
        {profile && <CountryProfileCard profile={profile} source={profileSource} flag={flag} />}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Layer switcher ── */}
      <section className="dashboard-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Layer</span>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {availableLayers.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setActiveLayer(l.id)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    layer?.id === l.id
                      ? "bg-white text-blue-600 shadow-sm"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {l.label}
                </button>
              ))}
              {layers.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setActiveLayer(l.id)}
                  className="rounded-md px-3 py-1 text-xs font-medium text-slate-500 hover:text-slate-700"
                >
                  {l.title}
                </button>
              ))}
            </div>
          </div>
          <p className="flex items-center gap-1 text-xs text-slate-500">
            Click any region for detail
            <InfoTip label="About this map" align="right">
              Rendered from cached geoBoundaries polygons, not an embedded GIS map. That is what
              lets a click combine this layer with job-posting demand and education attainment in
              one panel — an embedded map can only show its own attributes. Regions with no value
              are grey and are never drawn as zero.
            </InfoTip>
          </p>
        </div>
        {layer && <p className="mt-2 text-xs text-slate-500">{layer.note}</p>}
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* ── Map ── */}
        <section className="dashboard-card p-4 lg:col-span-2">
          {/* Above the loading/failed/loaded branches rather than inside one: the
              way back has to be present while boundaries are still fetching and
              when they fail, which are the states with nothing else to click. */}
          <div className="mb-3">
            <RegionalViewHeader country={country} onBack={backToAfrica} />
          </div>
          {loading ? (
            <div className="flex h-96 items-center justify-center text-sm text-slate-400">
              Loading boundaries…
            </div>
          ) : geo.length === 0 ? (
            <div className="flex h-96 items-center justify-center text-sm text-slate-500">
              Boundary file could not be loaded.
            </div>
          ) : (
            <>
              <svg viewBox="0 0 600 400" className="h-96 w-full" role="img" aria-label={`${layer?.label} by region in ${country}`}>
                {pathGen &&
                  geo.map((f) => {
                    const name = regionName(f);
                    const value = layer?.values.get(name);
                    const isActive = selected === name || hovered === name;
                    return (
                      <path
                        key={name}
                        d={pathGen(f as never) ?? undefined}
                        fill={scale ? scale(value) : NO_DATA}
                        stroke={isActive ? "#0f172a" : "#ffffff"}
                        strokeWidth={isActive ? 1.6 : 0.6}
                        className="cursor-pointer transition-[stroke-width]"
                        onMouseEnter={() => setHovered(name)}
                        onMouseLeave={() => setHovered(null)}
                        onClick={() => setSelected(name === selected ? null : name)}
                      >
                        <title>
                          {name}
                          {value === undefined ? " — no data" : ` — ${formatInt(value)} ${layer?.unit ?? ""}`}
                        </title>
                      </path>
                    );
                  })}
              </svg>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  lowest
                  {RAMP.map((c) => (
                    <span key={c} className="inline-block h-3 w-5 rounded-sm" style={{ backgroundColor: c }} />
                  ))}
                  highest
                </span>
                {/* Stating the binning matters: shade is rank, not magnitude, so
                    two adjacent shades are not a fixed distance apart. */}
                <span>ranked into {RAMP.length} equal groups &mdash; hover for the actual value</span>
                <span className="flex items-center gap-1">
                  <span className="inline-block h-3 w-5 rounded-sm" style={{ backgroundColor: NO_DATA }} />
                  no data
                </span>
              </div>
            </>
          )}
        </section>

        {/* ── Detail panel ── */}
        <section className="dashboard-card p-5">
          {!selectedRegion ? (
            <div className="flex h-full min-h-64 flex-col items-center justify-center text-center">
              <MapPin className="h-8 w-8 text-slate-300" />
              <p className="mt-3 text-sm font-medium text-slate-600">Click a region</p>
              <p className="mt-1 max-w-56 text-xs text-slate-500">
                Everything known about it — postings, share, rank and education attainment — opens
                here.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">{selectedRegion}</h2>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close region detail"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-slate-500">{country}</p>

              <dl className="mt-4 space-y-3">
                <Metric
                  label="Job postings"
                  value={detail?.postings ? formatInt(detail.postings.jobs) : "—"}
                  sub={
                    detail?.postings
                      ? `${detail.postings.jobsShare}% of national · rank ${detail.rank} of ${detail.totalRegions}`
                      : "No postings placed to this region"
                  }
                />
                <Metric
                  label="Secondary or higher education"
                  value={detail?.att ? `${detail.att.value}%` : "—"}
                  sub={
                    detail?.att
                      ? `${attainment?.source} ${attainment?.surveyYear} · surveyed as “${detail.att.dhsName}”`
                      : "Not surveyed in this region — not zero"
                  }
                />
                <Metric
                  label="Median years of schooling"
                  value={
                    detail?.att?.medianYears !== undefined ? `${detail.att.medianYears}` : "—"
                  }
                  sub={
                    detail?.att?.medianYears !== undefined
                      ? "Population aged 6+, median years completed"
                      : detail?.att
                        ? "Survey published no median for this region"
                        : "Not surveyed in this region — not zero"
                  }
                />
              </dl>

              {!detail?.postings && !detail?.att && (
                <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">
                  This region has a boundary but no measured values in either layer. It is shown
                  grey on the map rather than as zero.
                </p>
              )}
            </>
          )}
        </section>
      </div>

      {/* ── Ranked bar ── */}
      {topRegions.length > 0 && (
        <section className="dashboard-card p-5">
          <h2 className="text-sm font-semibold text-slate-900">
            Top regions by job postings &mdash; {country}
          </h2>
          <div className="mt-3 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topRegions} layout="vertical" margin={{ top: 4, right: 32, bottom: 4, left: 8 }}>
                <XAxis type="number" hide />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={120}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "#64748b" }}
                />
                <Tooltip
                  cursor={{ fill: "#f1f5f9" }}
                  contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }}
                  formatter={(v, _n, item) => [`${formatInt(Number(v))} postings`, item?.payload?.full ?? ""]}
                  labelFormatter={() => ""}
                />
                <Bar dataKey="jobs" radius={[0, 4, 4, 0]} barSize={16}>
                  {topRegions.map((r) => (
                    <Cell
                      key={r.full}
                      fill={selected === r.full ? "#1d4ed8" : "#93c5fd"}
                      cursor="pointer"
                      onClick={() => setSelected(r.full === selected ? null : r.full)}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Country profile. Sits below the map because the map is the navigation
          and this is the detail it drills into. */}
      {profile && <CountryProfileCard profile={profile} source={profileSource} flag={flag} />}

    </div>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-2xl font-bold text-slate-900">{value}</dd>
      <dd className="text-xs text-slate-500">{sub}</dd>
    </div>
  );
}

/**
 * Africa-wide view: every country shaded by one indicator, click to drill in.
 *
 * The country layers come from the ingested profiles, so this is where that data
 * earns its place — a continent comparison the per-country page cannot show.
 * Postings sit alongside them so the socio-economic picture and the demand
 * picture are read on the same geometry.
 */
function AfricaView({
  data,
  indicators,
}: {
  data: DashboardData;
  indicators: Record<string, AtlasIndicators>;
}) {
  const { select } = useCountrySelection();
  const [geo, setGeo] = useState<Record<string, GeoFeature[]>>({});
  const [active, setActive] = useState("postings");
  const [hovered, setHovered] = useState<string | null>(null);

  const PATH = "/data/africa-continent.geojson";
  const features = geo[PATH] ?? [];
  const loading = geo[PATH] === undefined;

  useEffect(() => {
    if (geo[PATH] !== undefined) return;
    let cancelled = false;
    fetch(PATH)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((fc: { features: GeoFeature[] }) => {
        if (!cancelled) setGeo((p) => ({ ...p, [PATH]: fc.features ?? [] }));
      })
      .catch(() => {
        if (!cancelled) setGeo((p) => ({ ...p, [PATH]: [] }));
      });
    return () => {
      cancelled = true;
    };
  }, [geo]);

  const postings = useMemo(
    () => new Map(data.jobsByCountry.map((c) => [c.country, c.jobs])),
    [data.jobsByCountry],
  );

  const layers: (LayerDef & { fmt: (v: number) => string })[] = useMemo(() => {
    const fromProfile = (
      id: string,
      label: string,
      unit: string,
      pick: (p: AtlasIndicators) => number | null,
      fmt: (v: number) => string,
      note: string,
    ) => {
      const values = new Map<string, number>();
      for (const [name, p] of Object.entries(indicators)) {
        const v = pick(p);
        if (v !== null) values.set(name, v);
      }
      return { id, label, unit, values, note, fmt };
    };
    return [
      {
        id: "postings",
        label: "Job postings",
        unit: "postings",
        values: postings,
        note: "Live count from the job database. Countries with no postings ingested are grey, not zero.",
        fmt: (v: number) => `${formatInt(v)} postings`,
      },
      fromProfile("gdp", "GDP per capita (PPP)", "US$", (p) => p.gdpPerCapitaPpp, (v) => `$${formatInt(v)}`,
        "Africa All Data (GaDOE, CC BY-NC-SA 4.0). Transcribed from CIA World Factbook at an unstated date."),
      fromProfile("literacy", "Literacy", "%", (p) => p.literacyPct, (v) => `${v}%`,
        "Adult literacy rate. Africa All Data (GaDOE, CC BY-NC-SA 4.0)."),
      fromProfile("unemployment", "Unemployment", "%", (p) => p.unemploymentPct, (v) => `${v}%`,
        "Share of labour force. Africa All Data (GaDOE, CC BY-NC-SA 4.0)."),
      fromProfile("poverty", "Below poverty line", "%", (p) => p.belowPovertyPct, (v) => `${v}%`,
        "National poverty rate. Africa All Data (GaDOE, CC BY-NC-SA 4.0)."),
      fromProfile("life", "Life expectancy", "years", (p) => p.lifeExpectancy, (v) => `${v} yrs`,
        "At birth. Africa All Data (GaDOE, CC BY-NC-SA 4.0)."),
    ];
  }, [postings, indicators]);

  const layer = layers.find((l) => l.id === active) ?? layers[0];

  const { pathGen, scale } = useMemo(() => {
    if (features.length === 0) return { pathGen: null, scale: null };
    const projection = geoMercator().fitExtent(
      [
        [8, 8],
        [592, 512],
      ],
      { type: "FeatureCollection", features },
    );
    // Quantile bins, as in the region map: postings are heavily skewed and an
    // even split over the raw range would paint one country dark and the rest flat.
    const sorted = [...layer.values.values()].sort((a, b) => a - b);
    const thresholds = sorted.length
      ? RAMP.slice(1).map((_, i) => sorted[Math.floor(((i + 1) / RAMP.length) * sorted.length)] ?? Infinity)
      : [];
    return {
      pathGen: geoPath(projection),
      scale: (v: number | undefined) => {
        if (v === undefined) return NO_DATA;
        let b = 0;
        while (b < thresholds.length && v >= thresholds[b]) b += 1;
        return RAMP[Math.min(b, RAMP.length - 1)];
      },
    };
  }, [features, layer]);

  const ranked = useMemo(
    () =>
      [...layer.values.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([name, v]) => ({ name, value: v, label: layer.fmt(v) })),
    [layer],
  );

  const covered = layer.values.size;

  return (
    <div className="space-y-4">
      <section className="dashboard-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Layer</span>
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {layers.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setActive(l.id)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    layer.id === l.id ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <p className="flex items-center gap-1 text-xs text-slate-500">
            Click a country to open its profile
            <InfoTip label="About this map" align="right">
              Rendered from cached geometry, not an embedded GIS map, so a click can move the whole
              dashboard to that country rather than only showing the layer&rsquo;s own attributes.
              Countries the layer does not cover are grey and are never drawn as zero.
            </InfoTip>
          </p>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          {layer.note} <span className="text-slate-400">· {covered} of 54 countries have a value.</span>
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="dashboard-card p-4 lg:col-span-2">
          {loading ? (
            <div className="flex h-128 items-center justify-center text-sm text-slate-400">
              Loading Africa…
            </div>
          ) : features.length === 0 ? (
            <div className="flex h-128 items-center justify-center text-sm text-slate-500">
              Continent outline could not be loaded.
            </div>
          ) : (
            <>
              <svg viewBox="0 0 600 520" className="h-128 w-full" role="img" aria-label={`${layer.label} by country`}>
                {/* Backdrop: a graticule and a soft landmass halo, drawn from the
                    same projection so they stay registered with the countries at
                    any size. Generated rather than a background image — a raster
                    would need an external asset, would not line up with the
                    projection, and would blur on a high-DPI screen. */}
                <defs>
                  <filter id="atlas-halo" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="6" />
                  </filter>
                </defs>
                {pathGen && (
                  <g className="pointer-events-none">
                    <path d={pathGen(GRATICULE as never) ?? undefined} fill="none" stroke="#e8eef6" strokeWidth={0.7} />
                    {features.map((f) => (
                      <path
                        key={`halo-${regionName(f)}`}
                        d={pathGen(f as never) ?? undefined}
                        fill="#bfd4ee"
                        opacity={0.5}
                        filter="url(#atlas-halo)"
                      />
                    ))}
                  </g>
                )}
                {pathGen &&
                  features.map((f) => {
                    const name = f.properties.name ?? f.properties.shapeName ?? "";
                    const v = layer.values.get(name);
                    const isHot = hovered === name;
                    return (
                      <path
                        key={name}
                        d={pathGen(f as never) ?? undefined}
                        fill={scale ? scale(v) : NO_DATA}
                        stroke={isHot ? "#0f172a" : "#ffffff"}
                        strokeWidth={isHot ? 1.4 : 0.5}
                        className="cursor-pointer"
                        onMouseEnter={() => setHovered(name)}
                        onMouseLeave={() => setHovered(null)}
                        onClick={() => select(name)}
                      >
                        <title>
                          {name}
                          {v === undefined ? " — no data" : ` — ${layer.fmt(v)}`}
                        </title>
                      </path>
                    );
                  })}
              </svg>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  lowest
                  {RAMP.map((c) => (
                    <span key={c} className="inline-block h-3 w-5 rounded-sm" style={{ backgroundColor: c }} />
                  ))}
                  highest
                </span>
                <span className="flex items-center gap-1">
                  <span className="inline-block h-3 w-5 rounded-sm" style={{ backgroundColor: NO_DATA }} />
                  no data
                </span>
                <span>ranked into {RAMP.length} equal groups — hover for the actual value</span>
              </div>
            </>
          )}
        </section>

        <section className="dashboard-card p-5">
          <h2 className="text-sm font-semibold text-slate-900">Top 10 — {layer.label}</h2>
          <p className="mt-0.5 text-xs text-slate-500">Click a row to open that country</p>
          <ol className="mt-3 space-y-1">
            {ranked.map((r, i) => (
              <li key={r.name}>
                <button
                  type="button"
                  onClick={() => select(r.name)}
                  onMouseEnter={() => setHovered(r.name)}
                  onMouseLeave={() => setHovered(null)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                    hovered === r.name ? "bg-slate-100" : "hover:bg-slate-50"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="w-4 shrink-0 text-slate-400">{i + 1}</span>
                    <span className="truncate font-medium text-slate-700">{r.name}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-slate-600">{r.label}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

function EmptyShell({
  title,
  body,
  showSlot = true,
}: {
  title: string;
  body: string;
  showSlot?: boolean;
}) {
  return (
    <div className="space-y-4">
      <section className="dashboard-card p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <Layers className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{body}</p>
          </div>
        </div>
      </section>
      {showSlot && <ArcGisSlot />}
    </div>
  );
}

/** What an ingested ArcGIS layer needs, so the requirement is visible in the UI. */
function ArcGisSlot() {
  return (
    <section className="dashboard-card border-dashed p-5">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        Add an ArcGIS layer
        <InfoTip label="How ArcGIS layers are added">
          Feature Services emit GeoJSON with <code>?f=geojson</code>. That is cached to disk at
          build time and drawn with the same renderer as the layers above, so the atlas keeps
          working when the upstream service is down and no external map SDK is loaded.
        </InfoTip>
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-600">
        Supply a Feature Service URL or an exported GeoJSON, keyed by admin-1 region name so it
        joins to the boundaries already cached here. It needs a publisher, an item link and a
        confirmed licence — ArcGIS Online items frequently are not openly licensed, and an
        unlicensed layer is not published, the same rule applied to curriculum documents.
      </p>
    </section>
  );
}
