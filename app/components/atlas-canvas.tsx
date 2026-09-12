"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { geoGraticule, geoMercator, geoPath } from "d3-geo";
import { Eye, Minus, Moon, Plus, RotateCcw, Sun, X } from "lucide-react";
import { InfoTip } from "@/app/components/info-tip";
import { setTheme, useTheme, type Theme } from "@/lib/theme";
import s from "./atlas-canvas.module.css";

/**
 * The Spatial Atlas canvas — Claude Design "Dark Canvas" (spatial-atlas-b.html).
 *
 * The map fills the frame and every control is a glass panel over it: layer
 * switcher across the top, layers + distribution legend on the left, a ranked
 * strip along the bottom, zoom/basemap top-right, and a detail drawer on the
 * right when a shape is selected.
 *
 * Only presentation lives here. Callers supply the layers (every value real,
 * absent key = no data) and the drawer rows, so the null-is-not-zero rules stay
 * with the code that knows what each value means.
 *
 * Deliberately NOT ported from the design: its sample values (atlas-data.js is
 * hash-generated mock data) and its "AI Analyst" pill, which answered from
 * numbers computed in the page. The dashboard's copilot is already docked on
 * every page and routes figures through the governed, verified path.
 */

/* Barlow / Barlow Condensed are loaded once in app/layout.tsx and reach this
   component through --font-atlas-body / --font-atlas-heading, so the canvas and
   the rest of the dashboard cannot end up on different faces. */

export type AtlasFeature = {
  type: "Feature";
  id?: string;
  properties: { shapeName?: string; name?: string };
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
};

export type CanvasLayer = {
  id: string;
  label: string;
  unit: string;
  /** name -> value. Absent key means no data, which is never drawn as zero. */
  values: Map<string, number>;
  note: string;
  fmt: (v: number) => string;
};

const THEMES: Record<
  Theme,
  { ramp: string[]; grey: string; ink: string; basemaps: { name: string; ground: string; grat: string; stroke: string }[] }
> = {
  dark: {
    ramp: ["#24394d", "#33536f", "#416180", "#597ea3", "#749dc4", "#94bce3", "#cfe4f7"],
    grey: "rgba(148,188,227,.13)",
    ink: "#eaf1f8",
    basemaps: [
      { name: "steel dark", ground: "#0f1821", grat: "rgba(148,188,227,.10)", stroke: "#0f1821" },
      { name: "midnight", ground: "#0a0f14", grat: "rgba(148,188,227,.07)", stroke: "#0a0f14" },
      { name: "graphite", ground: "#1d2228", grat: "rgba(255,255,255,.06)", stroke: "#1d2228" },
      { name: "blueprint", ground: "#12212e", grat: "rgba(148,188,227,.22)", stroke: "#12212e" },
    ],
  },
  light: {
    ramp: ["#eef6ff", "#d6ebff", "#b5d9fd", "#94bce3", "#749dc4", "#597ea3", "#2c455d"],
    grey: "#d4d4d7",
    ink: "#1d1f20",
    basemaps: [
      { name: "paper", ground: "#f2f2f3", grat: "rgba(29,31,32,.09)", stroke: "#f2f2f3" },
      { name: "steel", ground: "#e2e6ea", grat: "rgba(44,69,93,.16)", stroke: "#e9ecef" },
      { name: "graphite", ground: "#dcdcde", grat: "rgba(29,31,32,.12)", stroke: "#e7e7ea" },
      { name: "blueprint", ground: "#e8eef4", grat: "rgba(44,69,93,.26)", stroke: "#e8eef4" },
    ],
  },
};
const CLASSES = 7;
const GRATICULE = geoGraticule().step([10, 10])();

/* The canvas no longer keeps its own theme store. It shares lib/theme.ts with
   the header toggle, so the map and the page around it cannot end up in
   different themes — and this control now switches the whole dashboard, not
   just the map. */

const WIDE = "(min-width: 1024px)";
const subscribeWide = (l: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", l);
  return () => m.removeEventListener("change", l);
};

/**
 * QUANTILE bins, not equal-interval. Posting demand is extremely skewed, so
 * slicing the raw range evenly paints one shape dark and leaves the rest flat.
 * Shade is therefore rank, not magnitude — the legend says so, and the exact
 * value is in the tooltip, strip and drawer.
 */
function quantileThresholds(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return [];
  return Array.from({ length: CLASSES - 1 }, (_, i) => sorted[Math.floor(((i + 1) / CLASSES) * sorted.length)] ?? Infinity);
}
function classOf(v: number | undefined, thresholds: number[]) {
  if (v === undefined) return -1;
  let b = 0;
  while (b < thresholds.length && v >= thresholds[b]) b += 1;
  return Math.min(b, CLASSES - 1);
}

type View = { key: string; k: number; x: number; y: number };

export function AtlasCanvas({
  features,
  nameOf,
  isoOf,
  layers,
  activeId,
  onLayer,
  selected,
  onSelect,
  context,
  status,
  about,
  scopeLabel,
  scopePlural,
  detailRows,
  detailAction,
  ariaLabel,
}: {
  features: AtlasFeature[];
  nameOf: (f: AtlasFeature) => string;
  isoOf?: (f: AtlasFeature) => string | undefined;
  layers: CanvasLayer[];
  activeId: string;
  onLayer: (id: string) => void;
  selected: string | null;
  onSelect: (name: string | null) => void;
  /** Left end of the top bar: where the reader is, and the way back out. */
  context: React.ReactNode;
  /** Loading / failure message drawn instead of the map. */
  status?: string | null;
  about: React.ReactNode;
  /** "country" / "region" — used in labels. */
  scopeLabel: string;
  scopePlural: string;
  detailRows: (name: string) => React.ReactNode;
  detailAction?: (name: string) => React.ReactNode;
  ariaLabel: string;
}) {
  const theme = useTheme();
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);
  const T = THEMES[theme];

  const [basemapIdx, setBasemapIdx] = useState(0);
  const [bmOpen, setBmOpen] = useState(false);
  const [opacity, setOpacity] = useState(1);
  const [hovered, setHovered] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; name: string } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0, bar: 40, strip: 62 });

  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);

  const layer = layers.find((l) => l.id === activeId) ?? layers[0];
  const basemap = T.basemaps[basemapIdx] ?? T.basemaps[0];
  const detailOpen = selected !== null;

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setSize({
        w: el.clientWidth,
        h: el.clientHeight,
        bar: barRef.current?.offsetHeight ?? 40,
        strip: stripRef.current?.offsetHeight ?? 62,
      });
    });
    ro.observe(el);
    if (barRef.current) ro.observe(barRef.current);
    return () => ro.disconnect();
  }, []);

  /* Fit the projection to the space the chrome actually leaves. */
  const pathGen = useMemo(() => {
    const { w, h, bar, strip } = size;
    if (!w || !h || features.length === 0) return null;
    const gut = 28;
    const top = bar + gut;
    const stripShown = !(wide && detailOpen);
    const bottom = h - (stripShown ? strip : 0) - gut;
    const right = w - (wide && detailOpen ? 340 : 0) - 48 - gut;
    let left = (wide ? 274 : 0) + gut;
    if (right - left < 260) left = gut;
    if (right - left < 80 || bottom - top < 80) return null;
    const projection = geoMercator().fitExtent(
      [
        [left, top],
        [right, bottom],
      ],
      { type: "FeatureCollection", features } as never,
    );
    return geoPath(projection);
  }, [size, features, wide, detailOpen]);

  // Zoom/pan resets whenever the projection is refitted. Keying the view to the
  // fit, instead of resetting it in an effect, avoids a frame at the old zoom.
  const fitKey = `${size.w}x${size.h}:${wide}:${detailOpen}:${features.length}`;
  const [viewState, setView] = useState<View>({ key: fitKey, k: 1, x: 0, y: 0 });
  const view = viewState.key === fitKey ? viewState : { key: fitKey, k: 1, x: 0, y: 0 };

  const zoomAt = (px: number, py: number, factor: number) =>
    setView((prev) => {
      const v = prev.key === fitKey ? prev : { key: fitKey, k: 1, x: 0, y: 0 };
      const k = Math.min(8, Math.max(1, v.k * factor));
      if (k === 1) return { key: fitKey, k: 1, x: 0, y: 0 };
      return { key: fitKey, k, x: px - (px - v.x) * (k / v.k), y: py - (py - v.y) * (k / v.k) };
    });

  // Wheel zoom needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  // The drawer refits the map under a stationary cursor, which fires no
  // pointerleave — so a selection change clears the tooltip explicitly.
  const select = (name: string | null) => {
    setTip(null);
    onSelect(name);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y, moved: false };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = ev.clientX - d.px;
      const dy = ev.clientY - d.py;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      setView((prev) => {
        const v = prev.key === fitKey ? prev : { key: fitKey, k: 1, x: 0, y: 0 };
        return { ...v, x: d.x + dx, y: d.y + dy };
      });
    };
    const up = () => {
      justDragged.current = drag.current?.moved ?? false;
      drag.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /* Classification over the shapes actually drawn, so legend counts add up. */
  const drawn = useMemo(() => {
    const rows = features.map((f) => ({ name: nameOf(f), v: layer?.values.get(nameOf(f)) }));
    const vals = rows.flatMap((r) => (r.v === undefined ? [] : [r.v]));
    const thresholds = quantileThresholds(vals);
    const ranked = rows
      .filter((r): r is { name: string; v: number } => r.v !== undefined)
      .sort((a, b) => b.v - a.v);
    return { rows, vals, thresholds, ranked, missing: rows.length - vals.length };
  }, [features, nameOf, layer]);

  const fill = (v: number | undefined) => {
    const c = classOf(v, drawn.thresholds);
    return c < 0 ? T.grey : T.ramp[c];
  };

  const legend = useMemo(() => {
    if (!layer || drawn.vals.length === 0) return null;
    const sorted = [...drawn.vals].sort((a, b) => a - b);
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const edges = [min, ...drawn.thresholds.map((t) => Math.min(t, max)), max];
    const counts = new Array(CLASSES).fill(0);
    for (const v of sorted) counts[classOf(v, drawn.thresholds)] += 1;
    return { sorted, min, max, edges, counts };
  }, [layer, drawn]);

  const selectedValue = selected ? layer?.values.get(selected) : undefined;
  const selectedRank = selected ? drawn.ranked.findIndex((r) => r.name === selected) + 1 : 0;
  const selectedFeature = selected ? features.find((f) => nameOf(f) === selected) : undefined;
  const iso = selectedFeature && isoOf ? isoOf(selectedFeature) : undefined;
  const dimOthers = hovered !== null;

  return (
    <div
      className={`${s.atlas} ${detailOpen ? s.detailOpen : ""}`}
      data-theme={theme}
    >
      <div className={s.stage} ref={stageRef}>
        <div className={s.map}>
          {status ? (
            <div className={s.status} style={{ background: basemap.ground }}>
              {status}
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${size.w || 1} ${size.h || 1}`}
              role="img"
              aria-label={ariaLabel}
              onPointerDown={onPointerDown}
              onPointerLeave={() => setTip(null)}
            >
              <rect width={size.w} height={size.h} fill={basemap.ground} />
              {pathGen && layer && (
                <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
                  <path
                    d={pathGen(GRATICULE as never) ?? undefined}
                    fill="none"
                    stroke={basemap.grat}
                    strokeWidth={0.6}
                    vectorEffect="non-scaling-stroke"
                  />
                  {drawn.rows.map(({ name, v }, i) => {
                    const isSel = selected === name;
                    const isHot = hovered === name;
                    return (
                      <path
                        key={`${name}-${i}`}
                        d={pathGen(features[i] as never) ?? undefined}
                        fill={fill(v)}
                        opacity={dimOthers && !isHot ? opacity * 0.45 : opacity}
                        stroke={isSel || isHot ? T.ink : basemap.stroke}
                        strokeWidth={isSel ? 1.8 : isHot ? 1.2 : 0.6}
                        vectorEffect="non-scaling-stroke"
                        style={{ cursor: "pointer", transition: "fill 250ms" }}
                        onPointerMove={(e) => {
                          const r = stageRef.current!.getBoundingClientRect();
                          setTip({ x: e.clientX - r.left + 14, y: e.clientY - r.top + 14, name });
                        }}
                        onPointerLeave={() => setTip(null)}
                        onClick={() => {
                          if (justDragged.current) {
                            justDragged.current = false;
                            return;
                          }
                          select(isSel ? null : name);
                        }}
                      />
                    );
                  })}
                </g>
              )}
            </svg>
          )}
        </div>

        {/* ── top bar ── */}
        <div className={s.bar} ref={barRef}>
          <div className={s.context}>{context}</div>
          <div className={s.chips} role="group" aria-label="Map layer">
            {layers.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={l.id === layer?.id}
                className={`${s.chip} ${l.id === layer?.id ? s.chipOn : ""}`}
                onClick={() => onLayer(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
          <div className={s.barEnd}>
            <div className={s.seg} role="group" aria-label="Map theme">
              <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>
                <Moon size={14} strokeWidth={1.5} />
                Dark
              </button>
              <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>
                <Sun size={14} strokeWidth={1.5} />
                Light
              </button>
            </div>
          </div>
        </div>

        {/* ── zoom + basemap ── */}
        {!status && (
          <div className={s.controls}>
            <button type="button" className={s.zbtn} aria-label="Zoom in" title="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.6)}>
              <Plus size={16} strokeWidth={1.5} />
            </button>
            <button type="button" className={s.zbtn} aria-label="Zoom out" title="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.6)}>
              <Minus size={16} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className={s.zbtn}
              aria-label="Reset view"
              title="Reset view"
              onClick={() => setView({ key: fitKey, k: 1, x: 0, y: 0 })}
            >
              <RotateCcw size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className={`${s.glass} ${s.bmToggle}`}
              aria-expanded={bmOpen}
              onClick={() => setBmOpen((o) => !o)}
            >
              Basemap ▾
            </button>
            {bmOpen && (
              <div className={`${s.glass} ${s.bmList}`}>
                {T.basemaps.map((b, i) => (
                  <button
                    key={b.name}
                    type="button"
                    className={`${s.bm} ${i === basemapIdx ? s.bmOn : ""}`}
                    onClick={() => setBasemapIdx(i)}
                  >
                    <i style={{ background: b.ground, boxShadow: `inset 0 0 0 1px ${b.grat}` }} />
                    <span>{b.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── ranked strip ── */}
        {layer && drawn.ranked.length > 0 && (
          <div className={s.strip} ref={stripRef}>
            <div className={s.stripLbl}>
              <span className={s.ttl}>
                Top {Math.min(12, drawn.ranked.length)}
                <br />
                {layer.label}
              </span>
            </div>
            <div className={s.stripRows}>
              {drawn.ranked.slice(0, 12).map((r, i) => (
                <button
                  key={r.name}
                  type="button"
                  className={`${s.sc} ${selected === r.name ? s.scOn : ""}`}
                  onClick={() => select(selected === r.name ? null : r.name)}
                  onMouseEnter={() => setHovered(r.name)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(r.name)}
                  onBlur={() => setHovered(null)}
                >
                  <em>{String(i + 1).padStart(2, "0")}</em>
                  <b>{layer.fmt(r.v)}</b>
                  <span title={r.name}>{r.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {tip && layer && (
          <div className={s.tip} style={{ left: tip.x, top: tip.y }}>
            <b>{tip.name}</b>
            <span>
              {layer.values.get(tip.name) === undefined ? "no data" : layer.fmt(layer.values.get(tip.name)!)}
            </span>
          </div>
        )}
      </div>

      {/* ── left column: layers + legend ── */}
      <div className={s.leftcol}>
        <section className={`${s.glass} ${s.drawer}`}>
          <div className={s.hd}>
            <span className={s.ttl}>Layers</span>
            <span className={s.ttl} style={{ marginLeft: "auto" }}>
              {layers.length} available
            </span>
          </div>
          <div className={s.rows}>
            {layers.map((l) => {
              const on = l.id === layer?.id;
              return (
                <div key={l.id} className={`${s.lrow} ${on ? s.lrowActive : ""}`}>
                  <button
                    type="button"
                    className={`${s.eye} ${on ? s.eyeOn : ""}`}
                    aria-label={`Show ${l.label}`}
                    aria-pressed={on}
                    onClick={() => onLayer(l.id)}
                  >
                    <Eye size={16} strokeWidth={1.5} />
                  </button>
                  <button type="button" className={s.lname} onClick={() => onLayer(l.id)}>
                    {l.label}
                  </button>
                  <span className={s.lmeta}>
                    {l.unit} · choropleth · {CLASSES} classes
                  </span>
                  {on && (
                    <>
                      <p className={s.lnote}>{l.note}</p>
                      <input
                        className={s.opacity}
                        type="range"
                        min={20}
                        max={100}
                        value={Math.round(opacity * 100)}
                        aria-label="Layer opacity"
                        onChange={(e) => setOpacity(Number(e.target.value) / 100)}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className={`${s.glass} ${s.legend}`}>
          <div className={s.hd}>
            <span className={s.ttl}>{layer?.label ?? "Legend"}</span>
            <span className={s.ttl} style={{ marginLeft: "auto", display: "inline-flex", gap: 6, alignItems: "center" }}>
              {CLASSES} ranked classes
              <InfoTip label="About this map">{about}</InfoTip>
            </span>
          </div>
          <div className={s.legendBody}>
            {legend && layer ? (
              <>
                <div className={s.hist} aria-hidden>
                  {legend.sorted.map((v, i) => (
                    <i
                      key={i}
                      style={{
                        height: `${2 + (legend.max > 0 ? Math.sqrt(Math.max(v, 0) / legend.max) : 0) * 52}px`,
                        background: fill(v),
                      }}
                    />
                  ))}
                </div>
                <div className={s.histx}>
                  <span>{layer.fmt(legend.min)} lowest</span>
                  <span>highest {layer.fmt(legend.max)}</span>
                </div>
                <div className={s.brk}>
                  {T.ramp.map((c, i) => (
                    <div key={c}>
                      <i style={{ background: c }} />
                      <span>
                        {layer.fmt(legend.edges[i])} – {layer.fmt(legend.edges[i + 1])}
                      </span>
                      <span>{legend.counts[i]}</span>
                    </div>
                  ))}
                  <div style={{ marginTop: 5 }}>
                    <i style={{ background: T.grey, border: "1px solid var(--hair)" }} />
                    <span>no data</span>
                    <span>{drawn.missing}</span>
                  </div>
                </div>
                {/* Stating the binning matters: shade is rank, not magnitude, so two
                    adjacent shades are not a fixed distance apart. */}
                <p className={s.legendNote}>
                  Each class holds an equal share of {scopePlural}, so shade is rank, not magnitude.
                  Grey is no data — never zero. Hover a shape for its value.
                </p>
              </>
            ) : (
              <p className={s.legendNote}>No {scopeLabel} on the map has a value for this layer.</p>
            )}
          </div>
          <div className={s.legendFoot}>Mercator · quantile classes · scroll to zoom, drag to pan</div>
        </section>
      </div>

      {/* ── detail drawer ── */}
      {selected && layer && (
        <section className={`${s.glass} ${s.detail}`} aria-label={`${selected} detail`}>
          <div className={s.detailHd}>
            <div>
              <div className={s.iso}>{iso ? `${iso} · ${scopeLabel}` : scopeLabel}</div>
              <h2 className={s.detailName}>{selected}</h2>
            </div>
            <button type="button" className={s.xclose} aria-label="Close detail" onClick={() => select(null)}>
              <X size={14} />
            </button>
          </div>
          <div className={s.headline}>
            <div className={s.ttl}>{layer.label}</div>
            <div className={s.big}>{selectedValue === undefined ? "no data" : layer.fmt(selectedValue)}</div>
            <div className={s.rank}>
              {selectedRank
                ? `rank ${selectedRank} of ${drawn.ranked.length} ${scopePlural} with a value`
                : "not ranked — no value on this layer, which is not zero"}
            </div>
          </div>
          <div className={s.detailRows}>
            {detailRows(selected)}
            <p className={s.detailNote}>{layer.note}</p>
          </div>
          {detailAction?.(selected)}
        </section>
      )}
    </div>
  );
}

/** One row of the detail drawer. `pct` draws the position bar; omit for none. */
export function DetailRow({
  label,
  value,
  sub,
  pct,
}: {
  label: string;
  value: string;
  sub?: string;
  pct?: number | null;
}) {
  return (
    <dl className={s.drow}>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {sub && <dd className={s.sub}>{sub}</dd>}
      {pct !== undefined && (
        <div className={s.dbar}>
          <i style={{ width: `${Math.max(0, Math.min(100, pct ?? 0)).toFixed(1)}%` }} />
        </div>
      )}
    </dl>
  );
}

/** The drawer's primary action — e.g. drilling from a country into its regions. */
export function DetailAction({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={s.detailAction} onClick={onClick}>
      {children}
    </button>
  );
}

/** Top-bar context block: a kicker, a name, and optionally the way back out. */
export function CanvasContext({
  kicker,
  name,
  action,
}: {
  kicker: string;
  name: string;
  action?: React.ReactNode;
}) {
  return (
    <>
      <div>
        <div className={s.ttl} style={{ fontSize: 10 }}>
          {kicker}
        </div>
        <div className={s.contextName}>{name}</div>
      </div>
      {action}
    </>
  );
}

export function BackButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={s.back} onClick={onClick}>
      {children}
    </button>
  );
}
