import { prisma } from "@/lib/prisma";
import { COUNTRIES, COUNTRY_FLAGS } from "@/lib/constants";
import {
  generateAlerts,
  generateInsights,
  getDemandMix,
  getEmergingTechnologies,
  getEmployerInsights,
  getSyllabusGap,
  getWeeklyCompanyTrend,
  getWeeklyJobTrend,
  getWeeklySalaryTrend,
  getWeeklySkillTrend,
  growthPct,
} from "@/lib/analytics";
import { hasSyllabus } from "@/lib/syllabus-data";
import { countDistinctEmployers } from "@/lib/employer-name";
import { isTechnologySkill } from "@/lib/technology-skills";
import {
  attainmentCountries,
  getCountryAttainment,
  getNationalAttainment,
  nationalSurveyYearSpan,
} from "@/lib/education-attainment";
import { getRegionalJobBreakdown } from "@/lib/regional-jobs";
import { getYouthEmploymentSnapshot } from "@/lib/youth-employment";
import { getDemographicsSnapshot } from "@/lib/demographics";
import { getWorkforceContext as getWorkforceIndicators } from "@/lib/workforce-context";

export { COUNTRIES, COUNTRY_FLAGS };

export type CountryFilter = (typeof COUNTRIES)[number];

function countryWhere(country: CountryFilter) {
  if (country === "All Countries") return {};
  return { country };
}

function asPercent(numerator: number, denominator: number) {
  if (denominator <= 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

export async function getTopSkills(where: Record<string, unknown>, totalJobs: number) {
  if (totalJobs === 0) return [];

  // Filter through the relation instead of an IN(...) list of job IDs, which
  // exceeds SQLite's bound-parameter limit on large datasets.
  const topSkills = await prisma.jobSkill.groupBy({
    by: ["skillId"],
    where: { job: where },
    _count: { skillId: true },
    orderBy: { _count: { skillId: "desc" } },
  });

  const skillRecords = await prisma.skill.findMany({
    where: { id: { in: topSkills.map((item) => item.skillId) } },
    select: { id: true, name: true, tier1: true },
  });
  const skillMap = new Map(skillRecords.map((item) => [item.id, item]));

  // Technology only. The platform is scoped to technology demand, so Finance,
  // Accounting, Leadership and Customer Service are out — and they are excluded
  // BEFORE the percentage denominator is taken, or every remaining share would
  // be computed against a total that includes skills no longer shown.
  const techSkills = topSkills.filter((item) => {
    const rec = skillMap.get(item.skillId);
    return rec ? isTechnologySkill(rec.name, rec.tier1) : false;
  });

  // Use total mentions across displayed skills so all bars share 100%
  const totalMentions = techSkills.reduce((sum, item) => sum + item._count.skillId, 0);

  return techSkills.map((item) => {
    const rec = skillMap.get(item.skillId);
    return {
      name: rec?.name ?? "Unknown",
      tier1: rec?.tier1 ?? "other",
      demandPct: asPercent(item._count.skillId, totalMentions),
      mentions: item._count.skillId,
    };
  });
}

export async function getDashboardData(country: CountryFilter = "All Countries") {
  const where = countryWhere(country);
  const now = Date.now();
  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
  const sixtyDaysAgo = new Date(now - 60 * 24 * 60 * 60 * 1000);
  const [
    totalJobs,
    companies,
    jobsWithSalary,
    averageSalaryData,
    recentJobs,
    olderJobs,
    recentCompanies,
    olderCompanies,
    recentSalaryAvg,
    olderSalaryAvg,
    recentSkillCount,
    olderSkillCount,
    lastSync,
  ] = await Promise.all([
    prisma.job.count({ where }),
    prisma.job.findMany({ where, distinct: ["company"], select: { company: true } }),
    prisma.job.count({ where: { ...where, salaryMinUsd: { not: null } } }),
    prisma.job.aggregate({ where, _avg: { salaryMinUsd: true } }),
    prisma.job.count({ where: { ...where, postedAt: { gte: thirtyDaysAgo } } }),
    prisma.job.count({
      where: { ...where, postedAt: { gte: sixtyDaysAgo, lt: thirtyDaysAgo } },
    }),
    prisma.job.findMany({
      where: { ...where, postedAt: { gte: thirtyDaysAgo } },
      distinct: ["company"],
      select: { company: true },
    }),
    prisma.job.findMany({
      where: { ...where, postedAt: { gte: sixtyDaysAgo, lt: thirtyDaysAgo } },
      distinct: ["company"],
      select: { company: true },
    }),
    prisma.job.aggregate({
      where: { ...where, postedAt: { gte: thirtyDaysAgo }, salaryMinUsd: { not: null } },
      _avg: { salaryMinUsd: true },
    }),
    prisma.job.aggregate({
      where: {
        ...where,
        postedAt: { gte: sixtyDaysAgo, lt: thirtyDaysAgo },
        salaryMinUsd: { not: null },
      },
      _avg: { salaryMinUsd: true },
    }),
    prisma.skill.count({
      where: { jobs: { some: { job: { ...where, postedAt: { gte: thirtyDaysAgo } } } } },
    }),
    prisma.skill.count({
      where: {
        jobs: {
          some: { job: { ...where, postedAt: { gte: sixtyDaysAgo, lt: thirtyDaysAgo } } },
        },
      },
    }),
    prisma.job.findFirst({ orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
  ]);

  const jobGrowth = growthPct(recentJobs, olderJobs);
  const companyGrowth = growthPct(
    countDistinctEmployers(recentCompanies.map((c) => c.company)),
    countDistinctEmployers(olderCompanies.map((c) => c.company)),
  );
  const skillsGrowth = growthPct(recentSkillCount, olderSkillCount);
  const salaryGrowth = growthPct(
    Math.round(recentSalaryAvg._avg.salaryMinUsd ?? 0),
    Math.round(olderSalaryAvg._avg.salaryMinUsd ?? 0),
  );

  const [jobsByCountry, jobsByCity, salaryByCountry, topSkillsWithName, regionalJobs] = await Promise.all([
    // Always fetch ALL countries for the map — it's the navigation tool, not a filtered view
    prisma.job.groupBy({
      by: ["country"],
      _count: { country: true },
      orderBy: { _count: { country: "desc" } },
    }),
    prisma.job.groupBy({
      by: ["city"],
      where,
      _count: { city: true },
      orderBy: { _count: { city: "desc" } },
      take: 10,
    }),
    prisma.job.groupBy({
      by: ["country"],
      where: { ...where, salaryMinUsd: { not: null } },
      _avg: { salaryMinUsd: true },
      orderBy: { _avg: { salaryMinUsd: "desc" } },
    }),
    getTopSkills(where, totalJobs),
    country === "All Countries" ? Promise.resolve(null) : getRegionalJobBreakdown(country),
  ]);

  const [emergingTechnologies, demandMix, syllabusGap, employerInsights] = await Promise.all([
    getEmergingTechnologies(where),
    getDemandMix(where, totalJobs),
    // Curriculum supply exists only for the countries in COUNTRY_CURRICULA (see
    // lib/syllabus-data.ts). Do not name them here — this comment has already
    // gone stale twice. Every other country, and "All Countries", resolves to
    // null and the UI renders a coverage note, never a substitute number.
    hasSyllabus(country) ? getSyllabusGap(country, where) : Promise.resolve(null),
    getEmployerInsights(where, totalJobs),
  ]);

  // Education attainment comes from the build-time cache
  // (lib/data/education-attainment.json), so these are synchronous reads — no
  // DHS or geoBoundaries request happens at render. Refresh with
  // `npm run build:attainment`.
  const attainment = {
    national: getNationalAttainment(),
    nationalYearSpan: nationalSurveyYearSpan(),
    country: country === "All Countries" ? null : getCountryAttainment(country),
    // Which countries have a regional breakdown, passed through rather than
    // imported by the client component — lib/education-attainment.ts pulls in a
    // 220 KB JSON cache that has no business in the browser bundle.
    regionalCountries: attainmentCountries(),
  };

  const [jobsTrend, companiesTrend, skillsTrend, salaryTrend] = await Promise.all([
    getWeeklyJobTrend(where),
    getWeeklyCompanyTrend(where),
    getWeeklySkillTrend(where),
    getWeeklySalaryTrend(where),
  ]);

  const avgSalaryUsd = Math.round(averageSalaryData._avg.salaryMinUsd ?? 0);

  const [insights, alerts] = await Promise.all([
    generateInsights(
      where,
      recentJobs,
      topSkillsWithName[0]?.name,
      avgSalaryUsd,
    ),
    generateAlerts(where, demandMix, emergingTechnologies),
  ]);

  const demographics = getDemographicsSnapshot(country);
  const workforceIndicators = getWorkforceIndicators(country);

  return {
    kpis: {
      totalJobs,
      // Merged and placeholder-free, so this agrees with Employer Insights.
      // companies.length is a raw SQL DISTINCT and counts spelling variants twice.
      uniqueCompanies: countDistinctEmployers(companies.map((c) => c.company)),
      // Counts what the site actually shows: technology skills. Counting all of
      // them would report more skills than any page lists.
      inDemandSkills: topSkillsWithName.length,
      avgSalaryUsd,
      salaryCoveragePct: asPercent(jobsWithSalary, totalJobs),
      jobsLast30Days: recentJobs,
      companiesLast30Days: countDistinctEmployers(recentCompanies.map((c) => c.company)),
      skillsLast30Days: recentSkillCount,
      growthPct: jobGrowth,
      companyGrowthPct: companyGrowth,
      skillsGrowthPct: skillsGrowth,
      salaryGrowthPct: salaryGrowth,
      // null = no curriculum for this country, so no gap can be computed.
      // Never fall back to a demand-side proxy here.
      curriculumGapPct: syllabusGap?.gapRate ?? null,
    },
    trends: {
      jobs: jobsTrend,
      companies: companiesTrend,
      skills: skillsTrend,
      salary: salaryTrend,
    },
    jobsByCountry: jobsByCountry.map((item) => ({
      country: item.country,
      jobs: item._count.country,
      flag: COUNTRY_FLAGS[item.country] ?? "🌍",
    })),
    regionalJobs,
    jobsByCity: jobsByCity.map((item) => ({
      city: item.city,
      jobs: item._count.city,
    })),
    salariesByCountry: salaryByCountry.map((item) => ({
      country: item.country,
      avgSalary: Math.round(item._avg.salaryMinUsd ?? 0),
      flag: COUNTRY_FLAGS[item.country] ?? "🌍",
    })),
    topSkills: topSkillsWithName,
    demandMix,
    syllabusGap,
    workforceContext: workforceIndicators,
    attainment,
    emergingTechnologies,
    employerInsights,
    youthEmployment: getYouthEmploymentSnapshot(country, topSkillsWithName),
    demographics,
    insights,
    alerts,
    meta: {
      country,
      totalJobs,
      lastUpdatedAt: (lastSync?.updatedAt ?? new Date()).toISOString(),
      dataSources: await prisma.job.groupBy({
        by: ["source"],
        where,
        _count: { source: true },
        orderBy: { _count: { source: "desc" } },
      }),
    },
  };
}

export async function getJobsList(
  country: CountryFilter = "All Countries",
  page = 1,
  limit = 20,
  source?: string,
) {
  const where = {
    ...countryWhere(country),
    ...(source ? { source } : {}),
  };
  const skip = (page - 1) * limit;
  const now = Date.now();
  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
  const sixtyDaysAgo = new Date(now - 60 * 24 * 60 * 60 * 1000);
  const [jobs, total, companies, recentJobs, olderJobs] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy: { postedAt: "desc" },
      skip,
      take: limit,
      include: {
        skills: { include: { skill: true }, take: 5 },
      },
    }),
    prisma.job.count({ where }),
    prisma.job.findMany({ where, distinct: ["company"], select: { company: true } }),
    prisma.job.count({ where: { ...where, postedAt: { gte: thirtyDaysAgo } } }),
    prisma.job.count({
      where: { ...where, postedAt: { gte: sixtyDaysAgo, lt: thirtyDaysAgo } },
    }),
  ]);

  return {
    jobs: jobs.map((job) => ({
      id: job.id,
      title: job.title,
      company: job.company,
      country: job.country,
      city: job.city,
      salaryMinUsd: job.salaryMinUsd,
      salaryMaxUsd: job.salaryMaxUsd,
      source: job.source,
      url: job.url,
      postedAt: job.postedAt.toISOString(),
      skills: job.skills.map((js) => js.skill.name),
    })),
    total,
    uniqueCompanies: companies.length,
    jobsLast30Days: recentJobs,
    growthPct: growthPct(recentJobs, olderJobs),
    source: source ?? null,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;
