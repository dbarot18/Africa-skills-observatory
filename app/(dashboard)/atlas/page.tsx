import { COUNTRIES, getDashboardData } from "@/lib/dashboard-data";
import { AtlasContent } from "@/app/components/atlas-content";
import { atlasLayersFor, ATLAS_LAYERS } from "@/lib/atlas-layers";

export default async function AtlasPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  const params = await searchParams;
  const country = COUNTRIES.includes(params.country as (typeof COUNTRIES)[number])
    ? (params.country as (typeof COUNTRIES)[number])
    : "All Countries";
  const data = await getDashboardData(country);
  const layers = country === "All Countries" ? ATLAS_LAYERS : atlasLayersFor(country);
  // key={country} remounts on a country change, which clears the selected
  // region without a setState effect that would flash the previous selection.
  return <AtlasContent key={country} data={data} layers={layers} country={country} />;
}
