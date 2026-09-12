"use client";

import { useEffect, useMemo, useState } from "react";
import { geoMercator, geoPath } from "d3-geo";
import { ISO3_TO_COUNTRY } from "@/lib/constants";
import type { CountryAttainment, NationalAttainment } from "@/lib/education-attainment";

type GeoFeature = {
  type: "Feature";
  id?: string;
  properties: { shapeName?: string; name?: string };
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
};

// Same five buckets the Nigeria-only panel used, applied unchanged to every
// country so the two views and all nine countries stay on one scale.
const TIERS = [
  { min: 45, color: "#059669", label: "45%+" },
  { min: 35, color: "#65a30d", label: "35–45%" },
  { min: 25, color: "#eab308", label: "25–35%" },
  { min: 15, color: "#f97316", label: "15–25%" },
  { min: -Infinity, color: "#dc2626", label: "Below 15%" },
];

/** Grey. Used for "no survey value", never for zero. */
const NO_DATA = "var(--no-value)";

function colorForValue(value: number) {
  return TIERS.find((t) => value >= t.min)?.color ?? NO_DATA;
}

function Legend() {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
      {TIERS.map((t) => (
        <span key={t.label} className="flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
          {t.label}
        </span>
      ))}
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: NO_DATA }} />
        No survey data
      </span>
    </div>
  );
}

/**
 * Loads a boundary file, keyed by path. Results are kept per path so switching
 * country and back does not refetch, and loading/empty are derived rather than
 * assigned — the effect never calls setState synchronously.
 */
function useGeo(path: string | null) {
  const [loaded, setLoaded] = useState<Record<string, GeoFeature[]>>({});
  const [failed, setFailed] = useState<Record<string, true>>({});

  useEffect(() => {
    if (!path || loaded[path] || failed[path]) return;
    let cancelled = false;
    fetch(path)
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load ${path}`);
        return r.json();
      })
      .then((d) => {
        if (!cancelled) setLoaded((prev) => ({ ...prev, [path]: d.features ?? [] }));
      })
      .catch(() => {
        if (!cancelled) setFailed((prev) => ({ ...prev, [path]: true }));
      });
    return () => {
      cancelled = true;
    };
  }, [path, loaded, failed]);

  const geo = path ? (loaded[path] ?? []) : [];
  const loading = path ? !loaded[path] && !failed[path] : false;
  return { geo, loading };
}

function Choropleth({
  geo,
  width,
  height,
  keyOf,
  valueOf,
  labelOf,
  ariaLabel,
  onSelect,
}: {
  geo: GeoFeature[];
  width: number;
  height: number;
  keyOf: (f: GeoFeature) => string;
  valueOf: (f: GeoFeature) => number | undefined;
  labelOf: (f: GeoFeature) => string;
  ariaLabel: string;
  onSelect?: (f: GeoFeature) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const padding = 8;

  const pathGen = useMemo(() => {
    if (geo.length === 0) return null;
    const projection = geoMercator().fitExtent(
      [
        [padding, padding],
        [width - padding, height - padding],
      ],
      { type: "FeatureCollection", features: geo },
    );
    return geoPath(projection);
  }, [geo, height, width]);

  const hoveredFeature = geo.find((f) => keyOf(f) === hovered);
  const hoveredValue = hoveredFeature ? valueOf(hoveredFeature) : undefined;

  if (!pathGen) return null;

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-72 w-full rounded-lg bg-slate-50"
        role="img"
        aria-label={ariaLabel}
        preserveAspectRatio="xMidYMid meet"
      >
        {geo.map((feature) => {
          const key = keyOf(feature);
          const value = valueOf(feature);
          const isHovered = hovered === key;
          return (
            <path
              key={key}
              d={pathGen(feature) ?? ""}
              fill={value !== undefined ? colorForValue(value) : NO_DATA}
              stroke={isHovered ? "var(--map-stroke-hot)" : "var(--map-stroke)"}
              strokeWidth={isHovered ? 1.5 : 0.5}
              opacity={isHovered ? 1 : 0.9}
              className={onSelect ? "cursor-pointer transition-opacity duration-150" : "cursor-default transition-opacity duration-150"}
              onMouseEnter={() => setHovered(key)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelect?.(feature)}
            />
          );
        })}
      </svg>

      {hoveredFeature && (
        <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 border border-[var(--hair)] bg-[var(--panel)] px-3 py-2 text-center text-xs text-slate-900">
          <p className="font-semibold">{labelOf(hoveredFeature)}</p>
          <p>
            {hoveredValue !== undefined ? `${hoveredValue}% secondary+ education` : "No survey data"}
          </p>
          {onSelect && <p className="mt-0.5 text-[10px] text-slate-300">Click to open regional view</p>}
        </div>
      )}
    </div>
  );
}

/** Africa-wide view: national attainment per country, latest survey each. */
export function NationalAttainmentMap({
  national,
  onSelectCountry,
}: {
  national: Record<string, NationalAttainment | undefined>;
  onSelectCountry?: (country: string) => void;
}) {
  const { geo, loading } = useGeo("/data/africa-continent.geojson");

  if (loading || geo.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg bg-slate-50 text-sm text-slate-500">
        Loading map…
      </div>
    );
  }

  return (
    <>
      <Choropleth
        geo={geo}
        width={560}
        height={520}
        keyOf={(f) => String(f.id ?? f.properties.name)}
        valueOf={(f) => national[String(f.id)]?.value}
        labelOf={(f) => {
          const iso3 = String(f.id);
          const name = ISO3_TO_COUNTRY[iso3] ?? f.properties.name ?? iso3;
          const year = national[iso3]?.surveyYear;
          return year ? `${name} · DHS ${year}` : String(name);
        }}
        ariaLabel="Secondary or higher education attainment by African country"
        onSelect={
          onSelectCountry
            ? (f) => {
                const name = ISO3_TO_COUNTRY[String(f.id)];
                if (name) onSelectCountry(name);
              }
            : undefined
        }
      />
      <Legend />
    </>
  );
}

/** Country view: admin-1 attainment for one country. */
export function SubnationalAttainmentMap({ data }: { data: CountryAttainment }) {
  const { geo, loading } = useGeo(data.geoJsonPath);
  const valueMap = useMemo(
    () => new Map(data.regions.map((r) => [r.shapeName, r.value])),
    [data.regions],
  );

  if (loading || geo.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg bg-slate-50 text-sm text-slate-500">
        Loading map…
      </div>
    );
  }

  return (
    <>
      <Choropleth
        geo={geo}
        width={420}
        height={460}
        keyOf={(f) => String(f.properties.shapeName)}
        valueOf={(f) => valueMap.get(String(f.properties.shapeName))}
        labelOf={(f) => String(f.properties.shapeName)}
        ariaLabel={`Secondary or higher education attainment by region, ${data.country}`}
      />
      <Legend />
      {(data.unmatchedDhsRegions.length > 0 || data.shapesWithoutData.length > 0) && (
        <p className="mt-2 text-[10px] leading-snug text-slate-500">
          {data.unmatchedDhsRegions.length > 0 && (
            <>
              Surveyed but not on this map (boundary file predates the region):{" "}
              {data.unmatchedDhsRegions.join(", ")}.{" "}
            </>
          )}
          {data.shapesWithoutData.length > 0 && (
            <>Grey areas have no value in the {data.surveyYear} survey: {data.shapesWithoutData.join(", ")}.</>
          )}
        </p>
      )}
    </>
  );
}
