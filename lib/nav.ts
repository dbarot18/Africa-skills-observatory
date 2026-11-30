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
} from "lucide-react";

export const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/salary", label: "Salary Insights", icon: DollarSign },
  { href: "/employers", label: "Employer Insights", icon: Building2 },
  { href: "/gaps", label: "Skill Gap", icon: BarChart3 },
  // A static page (public/learning-paths, built by onet/scripts/learning_paths_page.py) behind a
  // rewrite, not an app route: `external` makes the sidebar load it with a plain link.
  { href: "/learning-paths", label: "Learning Paths", icon: GraduationCap, external: true },
  { href: "/atlas", label: "Spatial Atlas", icon: Layers },
  { href: "/insights", label: "Insights", icon: LineChart },
  { href: "/parser", label: "AI Job Parser", icon: Sparkles },
  // Bot, not Sparkles: the parser already owns Sparkles, and two identical icons
  // in one sidebar reads as one feature listed twice.
  { href: "/copilot", label: "AI Copilot", icon: Bot },
  { href: "/sources", label: "Data Sources", icon: BookOpen },
  { href: "/reports", label: "Reports", icon: Download },
  { href: "/alerts", label: "Alerts", icon: Bell },
] as const;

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
