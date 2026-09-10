import { COUNTRIES } from "@/lib/dashboard-data";
import { CopilotPage } from "@/app/components/copilot-page";

/**
 * The copilot as a full page, for the sessions the dock is wrong for: reading a
 * long execution trace, comparing several answers, or working through curriculum
 * evidence side by side.
 *
 * Deliberately NOT a replacement for the docked panel. The dock exists because most
 * questions are about the chart already on screen, and both surfaces render the same
 * `CopilotContent`, so neither can drift from the other.
 *
 * Unlike every other route here this does not call `getDashboardData()` — that
 * aggregator runs ~40 queries to build charts this page has none of. The conversation
 * fetches what it needs through `/api/copilot`.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  const params = await searchParams;
  const country = COUNTRIES.includes(params.country as (typeof COUNTRIES)[number])
    ? (params.country as (typeof COUNTRIES)[number])
    : "All Countries";

  return <CopilotPage country={country} />;
}
