import { COUNTRIES } from "@/lib/dashboard-data";
import { getCachedDashboardData } from "@/lib/dashboard-cache";
import { COUNTRY_FLAGS } from "@/lib/constants";
import { AtlasContent } from "@/app/components/atlas-content";
import { atlasIndicators, getCountryProfile, PROFILE_SOURCE } from "@/lib/country-profiles";

export default async function AtlasPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  const params = await searchParams;
  const country = COUNTRIES.includes(params.country as (typeof COUNTRIES)[number])
    ? (params.country as (typeof COUNTRIES)[number])
    : "All Countries";
  const data = await getCachedDashboardData(country);
  // key={country} remounts on a country change, which clears the selected
  // region without a setState effect that would flash the previous selection.
  return (
    <AtlasContent
      key={country}
      data={data}
      country={country}
      profile={country === "All Countries" ? null : getCountryProfile(country)}
      profileSource={PROFILE_SOURCE}
      flag={COUNTRY_FLAGS[country] ?? "🌍"}
      indicators={atlasIndicators()}
    />
  );
}
