/**
 * Every skill a TEC course maps to must be a real `tier2` name in the taxonomy.
 * A misspelt name does not fail anywhere else: it silently drops out of the set
 * of taught skills, and Skill gap priorities on /kpis then lists a skill TEC does
 * teach as untaught.
 *
 * Run: npm run check:tec
 */
import taxonomy from "../lib/esco-taxonomy.json";
import { OFFICE_SUITE_SKILLS, TEC_COURSES } from "../lib/tec-programme";

const names = new Set((taxonomy as { entries: { tier2: string }[] }).entries.map((e) => e.tier2));
const missing: string[] = [];
for (const course of TEC_COURSES) {
  for (const skill of course.skills) if (!names.has(skill)) missing.push(`${course.title}: ${skill}`);
  // The mapping record stays complete (lib/tec-programme.ts header): a course
  // mapped to nothing would be a gap in it, even with no page reading `terms`.
  if (!course.skills.length && !course.terms.length) missing.push(`${course.title}: maps to nothing`);
  if (course.textOnly && !course.terms.length) missing.push(`${course.title}: textOnly but has no terms`);
}
for (const skill of OFFICE_SUITE_SKILLS) if (!names.has(skill)) missing.push(`office suite: ${skill}`);

if (missing.length) {
  console.error(`✗ ${missing.length} problem(s):\n  ${missing.join("\n  ")}`);
  process.exit(1);
}
console.log(`✓ ${TEC_COURSES.length} TEC courses; every mapped skill exists in the taxonomy`);
