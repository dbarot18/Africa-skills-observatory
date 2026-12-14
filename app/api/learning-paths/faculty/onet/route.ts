import { liveGroups } from "@/lib/learning-paths";
import { faculty, json } from "@/lib/learning-paths/api";
import { BASE_RULE, rulesFor } from "@/lib/learning-paths/content";
import { filterWords, jobSearch } from "@/lib/learning-paths/jobsearch";
import { ONET } from "@/lib/learning-paths/signals";
import { getVersion } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";

/**
 * For adding or changing a path. ?path= : the jobs a path counts now, with its title filter in plain words.
 * ?q= : the O*NET occupations behind the dashboard's jobs whose titles match what faculty typed (or a code
 * prefix), each with its live postings, example titles and the path holding it now.
 */
export const GET = faculty(async (req) => {
  const url = new URL(req.url);
  const key = (url.searchParams.get("path") ?? "").trim();
  if (key) {
    // a path's own jobs now, for changing them
    const [groups, draft] = await Promise.all([liveGroups(), getVersion("draft")]);
    const c = draft.content.paths.find((p) => p.key === key);
    if (!c) return json(404, { error: `there is no path "${key}"` });
    const r = rulesFor(draft.content).paths.find((x) => x.key === key);
    return json(200, {
      key, retired: c.status === "retired", fallback: Boolean(BASE_RULE[key]?.fallback), occ: r?.occ ?? c.rule?.occ ?? [],
      filter: filterWords(r ? r.title : c.rule?.title), current: jobSearch(draft.content, groups).pathJobs(key), source: ONET.source,
    });
  }
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return json(200, { matches: [], partial: false, source: ONET.source });
  const [groups, draft] = await Promise.all([liveGroups(), getVersion("draft")]);
  const js = jobSearch(draft.content, groups);
  return json(200, { ...js.search(q), source: ONET.source });
});
