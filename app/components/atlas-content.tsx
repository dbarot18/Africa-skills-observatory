"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Layers } from "lucide-react";
import type { DashboardData } from "@/lib/dashboard-data";
import type { AtlasIndicators, CountryProfile, ProfileSource } from "@/lib/country-profiles";
import { CountryProfileCard } from "@/app/components/country-profile";
import { useCountrySelection } from "@/lib/use-country-selection";
import { InfoTip } from "@/app/components/info-tip";
import { formatInt } from "@/app/components/charts/shared";
import {
  AtlasCanvas,
  BackButton,
  CanvasContext,
  DetailAction,
  DetailRow,
  type AtlasFeature,
  type CanvasLayer,
} from "@/app/components/atlas-canvas";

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
 * Both views render through AtlasCanvas (the "Dark Canvas" design): the map
 * fills the frame and the layers, legend, ranked strip and detail drawer sit
 * over it. Layers ingested from ArcGIS drop in as another CanvasLayer once
 * supplied — everything is just "a value per shape name".
 */

/** Declared locally, as app/components/attainment-map.tsx does — no @types/geojson dependency. */
type GeoFeature = AtlasFeature;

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

type LayerDef = CanvasLayer;

export function AtlasContent({
  data,
  country,
  profile,
  profileSource,
  flag,
  indicators,
}: {
  data: DashboardData;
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
        fmt: formatInt,
      });
    }
    if (attainment) {
      out.push({
        id: "attainment",
        label: "Secondary+ education",
        unit: "% of population 6+",
        values: new Map(attainment.regions.map((r) => [r.shapeName, r.value])),
        note: `${attainment.source} ${attainment.surveyYear}. Regions with no surveyed value are grey, never zero.`,
        fmt: (v) => `${v}%`,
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
          fmt: (v) => `${v} yrs`,
        });
      }
    }
    return out;
  }, [regional, attainment]);

  const layer = availableLayers.find((l) => l.id === activeLayer) ?? availableLayers[0];

  /* ── No country selected: the whole continent ── */
  if (country === "All Countries") {
    return <AfricaView data={data} indicators={indicators} />;
  }

  if (!geoPathUrl) {
    // No region map, but the country profile is independent of boundaries and is
    // most of the value on this page — show it rather than an empty page.
    return (
      <div className="space-y-4 p-4 sm:p-6">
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
    <div className="flex min-h-0 flex-1 flex-col">
      <AtlasCanvas
        features={geo}
        nameOf={regionName}
        layers={availableLayers}
        activeId={layer?.id ?? ""}
        onLayer={setActiveLayer}
        selected={selected}
        onSelect={setSelected}
        scopeLabel="region"
        scopePlural="regions"
        ariaLabel={`${layer?.label} by region in ${country}`}
        status={loading ? "Loading boundaries…" : geo.length === 0 ? "Boundary file could not be loaded." : null}
        context={
          <CanvasContext
            kicker="Regional view"
            name={country}
            action={
              <BackButton onClick={backToAfrica}>
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Africa
              </BackButton>
            }
          />
        }
        about={
          <>
            Rendered from cached geoBoundaries polygons, not an embedded GIS map. That is what lets a
            click combine this layer with job-posting demand and education attainment in one panel —
            an embedded map can only show its own attributes. Regions with no value are grey and are
            never drawn as zero.
          </>
        }
        detailRows={(name) => {
          const postings = regional?.regions.find((r) => r.name === name);
          const att = attainment?.regions.find((r) => r.shapeName === name);
          const rank = regional
            ? [...regional.regions].sort((a, b) => b.jobs - a.jobs).findIndex((r) => r.name === name) + 1
            : 0;
          return (
            <>
              <DetailRow
                label="Job postings"
                value={postings ? formatInt(postings.jobs) : "—"}
                sub={
                  postings
                    ? `${postings.jobsShare}% of national · rank ${rank} of ${regional?.regions.length ?? 0}`
                    : "No postings placed to this region"
                }
              />
              <DetailRow
                label="Secondary or higher education"
                value={att ? `${att.value}%` : "—"}
                sub={
                  att
                    ? `${attainment?.source} ${attainment?.surveyYear} · surveyed as “${att.dhsName}”`
                    : "Not surveyed in this region — not zero"
                }
              />
              <DetailRow
                label="Median years of schooling"
                value={att?.medianYears !== undefined ? `${att.medianYears}` : "—"}
                sub={
                  att?.medianYears !== undefined
                    ? "Population aged 6+, median years completed"
                    : att
                      ? "Survey published no median for this region"
                      : "Not surveyed in this region — not zero"
                }
              />
              {!postings && !att && (
                <DetailRow
                  label="No measured values"
                  value=""
                  sub="This region has a boundary but no value in any layer. It is grey on the map rather than zero."
                />
              )}
            </>
          );
        }}
      />

      {/* Country profile. Sits below the map because the map is the navigation
          and this is the detail it drills into. Carries its own padding: the
          atlas route is full-bleed for the canvas's sake, so a card here would
          otherwise sit flush against the viewport edge. */}
      {profile && (
        <div className="p-4 sm:p-6">
          <CountryProfileCard profile={profile} source={profileSource} flag={flag} />
        </div>
      )}
    </div>
  );
}

/**
 * The continent outline carries older/UN-style names for three countries. Unmapped,
 * they matched no value and drew grey as "no data" despite having one, and a click
 * drilled into a country name the rest of the app does not know.
 */
const GEO_ALIASES: Record<string, string> = {
  Swaziland: "Eswatini",
  "Guinea Bissau": "Guinea-Bissau",
  "United Republic of Tanzania": "Tanzania",
};
const countryName = (f: GeoFeature) => {
  const n = f.properties.name ?? f.properties.shapeName ?? "";
  return GEO_ALIASES[n] ?? n;
};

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
  // A click now opens the country's detail drawer; drilling into its regions is
  // the drawer's action, so every layer can be compared before leaving the map.
  const [selected, setSelected] = useState<string | null>(null);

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

  const layers: LayerDef[] = useMemo(() => {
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
        fmt: formatInt,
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

  const covered = layer.values.size;

  /** Position of a value within the layer's range, for the drawer's bars. */
  const positionOf = (l: LayerDef, v: number | undefined) => {
    if (v === undefined) return null;
    const all = [...l.values.values()];
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    return hi > lo ? ((v - lo) / (hi - lo)) * 100 : 100;
  };

  return (
    <AtlasCanvas
      features={features}
      nameOf={countryName}
      isoOf={(f) => f.id}
      layers={layers}
      activeId={layer.id}
      onLayer={setActive}
      selected={selected}
      onSelect={setSelected}
      scopeLabel="country"
      scopePlural="countries"
      ariaLabel={`${layer.label} by country`}
      status={loading ? "Loading Africa…" : features.length === 0 ? "Continent outline could not be loaded." : null}
      context={<CanvasContext kicker={`${covered} of 54 with a value`} name="Africa" />}
      about={
        <>
          Rendered from cached geometry, not an embedded GIS map, so a click can open every layer for
          a country and then move the whole dashboard to it. Countries the layer does not cover are
          grey and are never drawn as zero.
        </>
      }
      detailRows={(name) =>
        layers.map((l) => {
          const v = l.values.get(name);
          return (
            <DetailRow
              key={l.id}
              label={l.label}
              value={v === undefined ? "—" : l.fmt(v)}
              sub={v === undefined ? "Not reported — not zero" : undefined}
              pct={positionOf(l, v)}
            />
          );
        })
      }
      detailAction={(name) => (
        <DetailAction onClick={() => select(name)}>
          Open {name} <ArrowRight className="h-4 w-4" />
        </DetailAction>
      )}
    />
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
