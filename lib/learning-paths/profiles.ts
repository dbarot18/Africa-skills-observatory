/**
 * What students read about an occupation in a learning path's details panel: O*NET 31.0's own description, titles
 * also used, core tasks, Hot Technology tools, preparation, skills, knowledge, interests and work styles, built as
 * onet/scripts/learning_paths_server.py page_profile builds the ones the page embeds for its generated paths.
 * A path faculty added or gave new jobs gets its occupations' profiles from here (/api/learning-paths/profiles).
 */
import onetJson from "./onet.json";
import profilesJson from "./profiles.json";

type Occ = { title: string; jz: number | null; tasks: [number, string][]; hot: string[] };
type Extra = { desc: string; also: string[]; knowledge: string[]; skills: string[]; styles: string[]; interests: string[]; edu: [string, number] | null };
export type Profile = Extra & { title: string; jz: number | null; tasks: string[]; tech: string[] };

const OCC = (onetJson as unknown as { occupations: Record<string, Occ> }).occupations;
const PROFILES = profilesJson as unknown as { source: string; jobZones: Record<string, { name: string; education: string }>; occupations: Record<string, Extra> };

/** learning_paths_server.PROFILE_TASKS and PROFILE_TECH */
const TASKS = 5, TECH = 8;

export const PROFILE_SOURCE = PROFILES.source;

export function profile(code: string): Profile | null {
  const o = OCC[code], e = PROFILES.occupations[code];
  if (!o || !e) return null;
  return { title: o.title, jz: o.jz, tasks: o.tasks.slice(0, TASKS).map((t) => t[1]), tech: o.hot.slice(0, TECH), ...e };
}
