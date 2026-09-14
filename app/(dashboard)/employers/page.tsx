import { COUNTRIES } from "@/lib/dashboard-data";
import { getCachedDashboardData } from "@/lib/dashboard-cache";
import { EmployersContent } from "@/app/components/employers-content";

export default async function EmployersPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  const params = await searchParams;
  const country = COUNTRIES.includes(params.country as (typeof COUNTRIES)[number])
    ? (params.country as (typeof COUNTRIES)[number])
    : "All Countries";
  const data = await getCachedDashboardData(country);
  return <EmployersContent data={data} />;
}
