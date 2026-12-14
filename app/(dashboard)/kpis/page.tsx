import { unstable_cache } from "next/cache";
import { COUNTRIES } from "@/lib/dashboard-data";
import { DASHBOARD_CACHE_TAG } from "@/lib/dashboard-cache";
import { getKpis } from "@/lib/kpis";
import { KpisContent } from "@/app/components/kpis-content";

/** Same one-hour window and tag as the dashboard cache: the rows move twice a month. */
function getCachedKpis(country: string) {
  return unstable_cache(() => getKpis(country), ["kpis", country], {
    revalidate: 60 * 60,
    tags: [DASHBOARD_CACHE_TAG],
  })();
}

export default async function KpisPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  const params = await searchParams;
  const country = COUNTRIES.includes(params.country as (typeof COUNTRIES)[number])
    ? (params.country as string)
    : "All Countries";
  const data = await getCachedKpis(country);
  return <KpisContent data={data} />;
}
