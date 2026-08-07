import { COUNTRIES, getDashboardData } from "@/lib/dashboard-data";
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
  const data = await getDashboardData(country);
  return <EmployersContent data={data} />;
}
