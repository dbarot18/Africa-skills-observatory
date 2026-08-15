/**
 * GIS layers for the Spatial Atlas.
 *
 * Layers are ingested from ArcGIS and CACHED TO DISK at build time, exactly as
 * the DHS attainment data is (scripts/build-education-attainment.mjs). Nothing
 * here is fetched at render:
 *
 *   - A live Feature Service call on every page view makes the dashboard's
 *     uptime depend on someone else's server, and Esri rate-limits.
 *   - The ArcGIS Maps SDK is a megabyte-plus of JavaScript from an external
 *     CDN. The app already renders choropleths with d3-geo and its own
 *     Choropleth component, so a second mapping stack would buy nothing and
 *     would need a CSP exemption to load.
 *
 * ArcGIS Feature Services return GeoJSON directly with `?f=geojson`, which is
 * what the existing renderer already consumes.
 *
 * PROVENANCE: every layer must name its source and licence. ArcGIS Online items
 * carry per-item terms that are often NOT open — some are Esri-licensed,
 * redistribution-restricted, or organisation-internal. A layer with no
 * confirmed licence does not ship, the same standard applied to curriculum
 * documents and geoBoundaries (CC BY 4.0).
 */

export type AtlasLayerKind =
  /** One value per admin region, drawn as a filled choropleth. */
  | "region-value"
  /** Discrete located features — institutions, facilities, sites. */
  | "point";

export type AtlasLayer = {
  id: string;
  title: string;
  /** One line describing what the layer shows, for the layer picker. */
  summary: string;
  kind: AtlasLayerKind;
  /** App country name this layer covers, or "Africa" for continent-wide. */
  country: string;
  /** Cached GeoJSON under public/data/atlas/, written by the build script. */
  geoJsonPath: string;
  /** What one value means, e.g. "graduates per year". Rendered with the legend. */
  valueUnit?: string;
  /** Property on each feature holding the value, for region-value layers. */
  valueField?: string;
  /** Property holding the region or feature name. */
  labelField: string;
  source: string;
  sourceUrl?: string;
  /** Licence as published by the item. Never guess this. */
  licence: string;
  /** Anything that would mislead a reader if unstated. */
  caveat?: string;
};

/**
 * No layers ingested yet. The atlas page renders an explicit empty state rather
 * than a demo layer — a placeholder map would be indistinguishable from real
 * data, which is the one thing this project does not do.
 */
export const ATLAS_LAYERS: AtlasLayer[] = [];

export function atlasLayersFor(country: string): AtlasLayer[] {
  return ATLAS_LAYERS.filter((l) => l.country === country || l.country === "Africa");
}
