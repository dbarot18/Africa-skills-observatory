import { COUNTRIES } from "@/lib/dashboard-data";
import { getCachedDashboardData } from "@/lib/dashboard-cache";
import { SalaryContent } from "@/app/components/salary-content";

export default async function SalaryPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  const params = await searchParams;
  const country = COUNTRIES.includes(params.country as (typeof COUNTRIES)[number])
    ? (params.country as (typeof COUNTRIES)[number])
    : "All Countries";
  const data = await getCachedDashboardData(country);
  return <SalaryContent data={data} />;
}
