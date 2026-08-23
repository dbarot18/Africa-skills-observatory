/**
 * Removes non-technology Skill rows and their JobSkill links.
 *
 * The platform reports a TECHNOLOGY gap: lib/technology-skills.ts filters both
 * demand and supply, so finance, accounting, leadership, communication, customer
 * service, sales/CRM and marketing skills are already excluded from every read.
 * Storing them added rows nothing displays.
 *
 * Job rows are NOT touched. Postings whose only skills were non-technology keep
 * their row and simply carry no skills — they still count as postings ingested,
 * they just contribute nothing to skill analysis. Deleting those postings would
 * be irreversible: expired listings cannot be re-fetched.
 *
 * JobSkill links go automatically (onDelete: Cascade on the Skill relation).
 *
 * Pointless on its own: lib/ingest/shared.ts also filters at write time, or the
 * next sync would recreate every row this removes.
 *
 * DRY RUN BY DEFAULT. Pass --apply to delete.
 *
 *   DATABASE_URL="postgresql://…" node scripts/prune-non-technology-skills.mjs
 *   DATABASE_URL="postgresql://…" node scripts/prune-non-technology-skills.mjs --apply
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import pg from "pg";
import { isTechnologySkill } from "../lib/technology-skills.ts";

const APPLY = process.argv.includes("--apply");
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL to the database to prune.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

try {
  const host = url.match(/@([^/:]+)/)?.[1] ?? "(unknown)";
  console.log(`target: ${host}\n`);

  const skills = await prisma.skill.findMany({ select: { id: true, name: true, tier1: true } });
  const nonTech = skills.filter((s) => !isTechnologySkill(s.name, s.tier1));
  const links = await prisma.jobSkill.count({ where: { skillId: { in: nonTech.map((s) => s.id) } } });

  console.log(`skills: ${skills.length} total, ${skills.length - nonTech.length} technology, ${nonTech.length} to remove`);
  console.log(`links to remove: ${links}`);
  console.log(`\nlargest removals:`);
  const counts = await prisma.jobSkill.groupBy({
    by: ["skillId"],
    where: { skillId: { in: nonTech.map((s) => s.id) } },
    _count: true,
    orderBy: { _count: { skillId: "desc" } },
    take: 10,
  });
  const byId = new Map(nonTech.map((s) => [s.id, s.name]));
  for (const c of counts) console.log(`  ${String(c._count).padStart(5)}  ${byId.get(c.skillId)}`);

  if (!APPLY) {
    console.log("\nDRY RUN — nothing deleted. Re-run with --apply.");
  } else {
    const res = await prisma.skill.deleteMany({ where: { id: { in: nonTech.map((s) => s.id) } } });
    const after = {
      skills: await prisma.skill.count(),
      links: await prisma.jobSkill.count(),
      jobs: await prisma.job.count(),
    };
    console.log(`\ndeleted ${res.count} skills (links cascaded)`);
    console.log("after:", after);
  }
} finally {
  await prisma.$disconnect();
  await pool.end();
}
