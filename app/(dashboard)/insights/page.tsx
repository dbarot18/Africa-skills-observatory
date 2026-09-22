import { getInsightsData } from "@/lib/insights-data";
import { InsightsContent } from "@/app/components/insights-content";

/**
 * Cross-country Insights.
 *
 * Deliberately NOT filtered by the header's country selector. Every chart here
 * compares countries against each other, so narrowing to one country would
 * leave a single point and nothing to compare it with — the page answers "how
 * does this country sit against the rest", which is the opposite of what the
 * filter does.
 */
/**
 * Rendered per request, not prerendered. The page takes no searchParams, so Next
 * would otherwise statically generate it at build time — and the build has no
 * database, which fails the whole build rather than the page. The data behind it
 * is cached for an hour in lib/insights-data.ts, so this costs one query per
 * hour, not one per visitor.
 */
export const dynamic = "force-dynamic";

export default async function InsightsPage() {
  const data = await getInsightsData();
  return <InsightsContent data={data} />;
}
