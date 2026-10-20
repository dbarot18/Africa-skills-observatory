/**
 * Join the posting corpus's skills to the socio-economic clusters.
 *
 * The clusters are NOT computed here. They come from
 * lib/data/socioeconomic-clusters.json, written by
 * scripts/kmeans_socioeconomic_clusters.py — the same file the Insights panel
 * draws — so this export and the panel cannot disagree about which country is in
 * which group. Run the Python script first if the clusters need refreshing.
 *
 * Writes:
 *   cluster-skill-mentions.csv   one row per (cluster, skill)      — pooled, misleading alone
 *   country-skill-cluster.csv    one row per (country, skill)      — the raw mapping
 *   cluster-coverage.csv         one row per (cluster, country)    — read this first
 *   cluster-skill-balanced.csv   one row per (cluster, skill)      — country-balanced
 *   cluster-skills.json          the balanced profile, for the charts
 *
 * ## The join is legitimate; the WEIGHTING is the problem
 *
 * The clusters are built from country-profile indicators that cover every
 * country equally. The skills come from a scraped posting corpus that does not:
 * South Africa alone is most of it. So pooling mentions would make a cluster
 * into whichever member we scraped hardest. `cluster-coverage.csv` reports, per
 * cluster, how many members have ANY postings and what share of the cluster's
 * mentions its largest contributor supplies.
 *
 * ## Two profiles per cluster, and the pooled one is the misleading one
 *
 * `cluster-skill-balanced.csv` averages the member countries' OWN skill shares,
 * each country counting once, so a country with a few hundred postings carries
 * the same weight as one with tens of thousands. That is the number to read as a
 * statement about a cluster. A country joins the average only above
 * MIN_COUNTRY_MENTIONS, and the file records how many qualified; where only one
 * or two do, the "balanced" figure is nominal and the count says so.
 *
 * Countries with no postings stay in the coverage file with zero. Zero is a real
 * count here — the corpus genuinely holds none — unlike a missing indicator
 * (rule 5). Mentions are JobSkill rows: one per (posting, skill) pair.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";
import { dbTargetBanner } from "@/lib/db-target";
import clusterData from "@/lib/data/socioeconomic-clusters.json";

/** A country needs this many mentions before its shares join a cluster average. */
const MIN_COUNTRY_MENTIONS = 50;

/**
 * Separator for composite (country, skill) map keys. NUL cannot occur in a
 * country or skill name, so splitting on it is unambiguous — and it is written
 * as an escape, not as the raw byte, because a raw NUL in source is invisible
 * in every editor and reads as a space.
 */
const SEP = "\u0000";

type ClusterFile = {
  clusters: { id: number; name: string; members: string[] }[];
  points: { country: string; cluster: number; silhouette: number | null }[];
};

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const toCsv = (rows: unknown[][]) =>
  "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

async function main() {
  console.log(dbTargetBanner(process.env.DATABASE_URL));

  // ── clusters, from the Python output ──
  const data = clusterData as unknown as ClusterFile;
  const groups = data.clusters.map((c) => ({ id: String(c.id), name: c.name }));
  const nameOf = new Map(groups.map((g) => [g.id, g.name]));
  const clusterOf = new Map(data.points.map((p) => [p.country, String(p.cluster)]));
  const fitOf = new Map(data.points.map((p) => [p.country, p.silhouette]));

  // ── skills per country ──
  const rows = await prisma.jobSkill.findMany({
    select: {
      job: { select: { country: true } },
      skill: { select: { name: true, tier1: true } },
    },
  });
  await prisma.$disconnect();

  const countrySkill = new Map<string, number>();
  const countryTotal = new Map<string, number>();
  const tier1Of = new Map<string, string>();
  for (const r of rows) {
    const key = `${r.job.country}${SEP}${r.skill.name}`;
    tier1Of.set(r.skill.name, r.skill.tier1 ?? "Unclassified");
    countrySkill.set(key, (countrySkill.get(key) ?? 0) + 1);
    countryTotal.set(r.job.country, (countryTotal.get(r.job.country) ?? 0) + 1);
  }

  // ── country x skill, with its cluster ──
  const countryRows: unknown[][] = [
    ["country", "cluster", "fit_to_cluster", "skill", "tier1", "mentions", "pct_of_country"],
  ];
  for (const [key, n] of [...countrySkill.entries()].sort()) {
    const [country, skill] = key.split(SEP);
    const cluster = clusterOf.get(country);
    const total = countryTotal.get(country) ?? 0;
    const fit = fitOf.get(country);
    countryRows.push([
      country,
      cluster !== undefined ? nameOf.get(cluster) : "(not clustered)",
      fit === null || fit === undefined ? "" : fit.toFixed(3),
      skill,
      tier1Of.get(skill),
      n,
      total ? ((n / total) * 100).toFixed(3) : "0",
    ]);
  }
  writeFileSync("country-skill-cluster.csv", toCsv(countryRows), "utf8");

  // ── cluster x skill, pooled ──
  const clusterSkill = new Map<string, number>();
  const clusterTotal = new Map<string, number>();
  for (const [key, n] of countrySkill.entries()) {
    const [country, skill] = key.split(SEP);
    const cluster = clusterOf.get(country);
    if (cluster === undefined) continue; // Missing an indicator, so never clustered.
    const ck = `${cluster}${SEP}${skill}`;
    clusterSkill.set(ck, (clusterSkill.get(ck) ?? 0) + n);
    clusterTotal.set(cluster, (clusterTotal.get(cluster) ?? 0) + n);
  }
  const clusterRows: unknown[][] = [["cluster", "skill", "tier1", "mentions", "pct_of_cluster"]];
  for (const [key, n] of [...clusterSkill.entries()].sort((a, b) => b[1] - a[1])) {
    const [cluster, skill] = key.split(SEP);
    const total = clusterTotal.get(cluster) ?? 0;
    clusterRows.push([
      nameOf.get(cluster) ?? cluster,
      skill,
      tier1Of.get(skill),
      n,
      total ? ((n / total) * 100).toFixed(3) : "0",
    ]);
  }
  writeFileSync("cluster-skill-mentions.csv", toCsv(clusterRows), "utf8");

  // ── coverage: the file that says whether any of this is readable ──
  const coverageRows: unknown[][] = [
    ["cluster", "country", "fit_to_cluster", "mentions", "pct_of_cluster_mentions", "closer_to_another_cluster"],
  ];
  const summary: string[] = [];
  const topByGroup = new Map<string, { country: string; share: number }>();
  for (const g of groups) {
    const members = data.points.filter((p) => String(p.cluster) === g.id);
    const total = clusterTotal.get(g.id) ?? 0;
    const withPostings = members.filter((m) => (countryTotal.get(m.country) ?? 0) > 0);
    const sorted = [...members].sort(
      (a, b) => (countryTotal.get(b.country) ?? 0) - (countryTotal.get(a.country) ?? 0),
    );
    for (const m of sorted) {
      const n = countryTotal.get(m.country) ?? 0;
      coverageRows.push([
        g.name,
        m.country,
        m.silhouette === null ? "" : m.silhouette.toFixed(3),
        n,
        total ? ((n / total) * 100).toFixed(2) : "0",
        m.silhouette !== null && m.silhouette < 0 ? "yes" : "no",
      ]);
    }
    const top = sorted[0];
    const topShare = total && top ? ((countryTotal.get(top.country) ?? 0) / total) * 100 : 0;
    if (top) topByGroup.set(g.id, { country: top.country, share: Number(topShare.toFixed(1)) });
    summary.push(
      `${g.name.padEnd(30)} ${String(total).padStart(7)} mentions  ` +
        `${withPostings.length}/${members.length} countries with postings  ` +
        `top: ${top?.country ?? "—"} ${topShare.toFixed(0)}%`,
    );
  }
  writeFileSync("cluster-coverage.csv", toCsv(coverageRows), "utf8");

  // ── country-balanced profile ──
  const balancedRows: unknown[][] = [
    ["cluster", "skill", "tier1", "balanced_pct", "contributing_countries", "countries_list"],
  ];
  const json: Record<string, unknown> = {};
  for (const g of groups) {
    const qualifying = data.points
      .filter((p) => String(p.cluster) === g.id && (countryTotal.get(p.country) ?? 0) >= MIN_COUNTRY_MENTIONS)
      .map((p) => p.country)
      .sort();
    const acc = new Map<string, number>();
    for (const country of qualifying) {
      const total = countryTotal.get(country) ?? 0;
      for (const [key, n] of countrySkill.entries()) {
        const [c, skill] = key.split(SEP);
        if (c !== country) continue;
        // Mean of per-country shares: each country contributes 1/qualifying.
        acc.set(skill, (acc.get(skill) ?? 0) + (n / total) * (100 / qualifying.length));
      }
    }
    const sorted = [...acc.entries()].sort((a, b) => b[1] - a[1]);
    for (const [skill, pct] of sorted) {
      balancedRows.push([g.name, skill, tier1Of.get(skill), pct.toFixed(3), qualifying.length, qualifying.join(" | ")]);
    }
    json[g.name] = {
      contributors: qualifying,
      totalMentions: clusterTotal.get(g.id) ?? 0,
      // The single largest contributor's share of the POOLED mentions — the
      // number that says how far the pooled profile is really one country.
      topContributor: topByGroup.get(g.id) ?? null,
      skills: sorted
        .filter(([, pct]) => pct > 0)
        .slice(0, 60)
        .map(([skill, pct]) => ({ skill, tier1: tier1Of.get(skill) ?? "Unclassified", pct: Number(pct.toFixed(3)) })),
    };
  }
  writeFileSync("cluster-skill-balanced.csv", toCsv(balancedRows), "utf8");
  writeFileSync("cluster-skills.json", JSON.stringify(json, null, 2), "utf8");

  console.log("\nwrote country-skill-cluster.csv, cluster-skill-mentions.csv, cluster-coverage.csv,");
  console.log("      cluster-skill-balanced.csv, cluster-skills.json\n");
  console.log("CONCENTRATION — how much of each cluster is one country:");
  summary.forEach((s) => console.log("  " + s));
  for (const g of groups) {
    const list = (json[g.name] as { contributors: string[] }).contributors;
    console.log(`  ${g.name.padEnd(30)} balanced over ${list.length} countries`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
