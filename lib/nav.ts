import {
  BarChart3,
  Bell,
  BookOpen,
  GraduationCap,
  Building2,
  Download,
  DollarSign,
  LayoutDashboard,
  Layers,
  LineChart,
  Sparkles,
  Bot,
  Target,
  ShieldCheck,
} from "lucide-react";

export const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/salary", label: "Salary Insights", icon: DollarSign },
  { href: "/employers", label: "Employer Insights", icon: Building2 },
  { href: "/gaps", label: "Skill Gap", icon: BarChart3 },
  { href: "/atlas", label: "Spatial Atlas", icon: Layers },
  { href: "/insights", label: "Insights", icon: LineChart },
  { href: "/kpis", label: "KPIs", icon: Target },
  { href: "/parser", label: "AI Job Parser", icon: Sparkles },
  // Bot, not Sparkles: the parser already owns Sparkles, and two identical icons
  // in one sidebar reads as one feature listed twice.
  { href: "/copilot", label: "AI Copilot", icon: Bot },
  { href: "/sources", label: "Data Sources", icon: BookOpen },
  { href: "/reports", label: "Reports", icon: Download },
  { href: "/alerts", label: "Alerts", icon: Bell },
] as const;

/**
 * The other two apps, listed under the dashboard's own pages and opened in a new
 * tab. The country query string is not forwarded: neither app reads it.
 *
 * Both addresses are PLACEHOLDERS until each app has a permanent one. Set
 * NEXT_PUBLIC_EMPLOYER_VERIFICATION_URL / NEXT_PUBLIC_LEARNING_PATHS_URL to replace
 * them without a code change; they are read when the app is built, so restart
 * `next dev` after changing either.
 */
export const EXTERNAL_NAV_ITEMS = [
  {
    // The company-research app in computer use/ (web/server.ts), on its default
    // local port.
    href: process.env.NEXT_PUBLIC_EMPLOYER_VERIFICATION_URL || "http://localhost:3001",
    label: "Employer Verification",
    icon: ShieldCheck,
  },
  {
    // Learning paths and faculty mode run as their own local server: this same
    // app on port 3002 with LEARNING_PATHS_STANDALONE set, which opens straight
    // on /learning-paths (see next.config.ts). This app still serves the page at
    // /learning-paths too, so a deployment can set the variable to that path.
    href: process.env.NEXT_PUBLIC_LEARNING_PATHS_URL || "http://localhost:3002",
    label: "Learning Paths",
    icon: GraduationCap,
  },
];

export const PAGE_META: Record<string, { title: string; subtitle: string }> = {
  "/": {
    title: "Overview",
    subtitle: "Live African job-market demand, with official labour indicators as context",
  },
  "/jobs": {
    title: "Jobs Overview",
    subtitle: "Browse live job postings ingested from public job boards",
  },
  "/salary": {
    title: "Salary Insights",
    subtitle: "Compensation from postings that disclose salary (coverage varies)",
  },
  "/employers": {
    title: "Employer Insights",
    subtitle: "Who is hiring, derived from posting volume — not headcount or pay",
  },
  "/atlas": {
    title: "Spatial Atlas",
    subtitle: "GIS layers mapped against job-posting demand",
  },
  "/insights": {
    title: "Insights",
    subtitle: "Countries compared across the Africa GeoPortal indicators",
  },
  "/kpis": {
    title: "KPIs",
    subtitle: "TEC programme KPIs: skill gaps, reach, inclusion and opportunity",
  },
  "/gaps": {
    title: "Skill Gap",
    subtitle: "Demand vs supply analysis across skill categories",
  },
  "/parser": {
    title: "AI Job Parser",
    subtitle: "Read job postings from any site — used where the official APIs return nothing",
  },
  "/copilot": {
    title: "AI Copilot",
    subtitle: "Explore jobs, skills, and curriculum gaps",
  },
  "/sources": {
    title: "Data Sources",
    subtitle: "Verify where every indicator and job count comes from",
  },
  "/reports": {
    title: "Reports",
    subtitle: "Export analytics from the live job database",
  },
  "/alerts": {
    title: "Alerts",
    subtitle: "Notices from recent ingestions and demand concentration",
  },
};
