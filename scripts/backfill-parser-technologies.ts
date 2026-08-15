/**
 * Backfill `Job.technologies` for AI Parser rows ingested before the column was
 * written (see `lib/agent/normalize.ts`).
 *
 * Every tier-1 adapter persists `technologies` as its skill-source text, because
 * `Job` has no description column. The AI parser only wrote the site's own tags,
 * which African boards almost never publish, so the column was null on every
 * parsed row. `scripts/remigrate-skills.ts` rebuilds skills from
 * `title` + `technologies` alone, so those rows would have lost their
 * description-derived skills on the next re-migration.
 *
 * The value is reconstructed from each row's existing `JobSkill` links — data
 * already in the database, not re-inferred and not re-scraped. Rows whose skills
 * are all derivable from the title alone are still written, so the column stops
 * being null and the round-trip through `remigrate-skills` is lossless.
 *
 * Only touches rows where `technologies IS NULL`, so it is safe to re-run.
 *
 * Run with: npx tsx scripts/backfill-parser-technologies.ts [--dry-run]
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

async function main() {
  const dryRun = process.argv.includes("--dry-run");

  const jobs = await prisma.job.findMany({
    where: { source: { startsWith: "AI Parser" }, technologies: null },
    select: {
      id: true,
      title: true,
      source: true,
      skills: { select: { skill: { select: { name: true } } } },
    },
  });

  console.log(
    `${jobs.length} AI Parser row(s) with a null technologies column${dryRun ? " (dry run)" : ""}.`,
  );

  let written = 0;
  let skippedNoSkills = 0;

  for (const job of jobs) {
    const names = [...new Set(job.skills.map((s) => s.skill.name))].sort();
    if (names.length === 0) {
      // No skills were ever extracted for this row, so there is nothing to
      // reconstruct from. Writing an empty string would assert "we looked and
      // found none", which is not the same as "unknown" (CLAUDE.md rule 5).
      skippedNoSkills += 1;
      continue;
    }

    const technologies = names.join(", ");
    if (dryRun) {
      console.log(`  [${job.source}] ${job.title.slice(0, 60)} -> ${technologies}`);
    } else {
      await prisma.job.update({ where: { id: job.id }, data: { technologies } });
    }
    written += 1;
  }

  console.log(
    `\n${dryRun ? "Would write" : "Wrote"} ${written} row(s). ` +
      `Left ${skippedNoSkills} row(s) null — no skills to reconstruct from.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
