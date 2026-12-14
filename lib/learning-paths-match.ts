/**
 * Learning-path membership, as a pure function of the exported rules
 * (lib/learning-paths/rules.json, written by onet/scripts/learning_paths_rules.py).
 *
 * A port of `in_path` in onet/scripts/learning_paths.py, kept free of imports so it
 * can be checked on its own against the Python counts:
 *   node --experimental-strip-types onet/scripts/check_learning_paths_match.mts
 */

export type PathRule = {
  key: string;
  area: string;
  name: string;
  occ: string[];
  title: string | null;
  notTitle: boolean;
  fallback: boolean;
  snapshotPostings: number;
};

export type Rules = {
  areas: { key: string; name: string }[];
  exclude: { prefix: string; codes: string[]; except_path: string };
  paths: PathRule[];
  snapshot: { postings: number; label: string };
};

export function makeMatcher(rules: Rules) {
  const paths = rules.paths.map((p) => ({
    ...p,
    // Python's re.search(pattern, title, re.I): a case-insensitive search, never anchored.
    titleRe: p.title ? new RegExp(p.title, "i") : null,
  }));
  type Path = (typeof paths)[number];
  const ex = rules.exclude;

  const matchOcc = (p: Path, code: string): boolean => {
    if (!p.occ.some((x) => code.startsWith(x))) return false;
    if (p.occ.includes(ex.prefix) && p.key !== ex.except_path && ex.codes.some((c) => code.startsWith(c))) return false;
    return true;
  };
  const claimedBySpecific = (code: string) => paths.some((p) => !p.fallback && matchOcc(p, code));

  /** learning_paths.in_path for one posting. */
  const inPath = (p: Path, code: string | null, title: string): boolean => {
    if (!code || !matchOcc(p, code)) return false;
    if (p.titleRe && !p.titleRe.test(title)) return false;
    if (p.notTitle && paths.some((o) => o.titleRe && o.area === p.area && o.titleRe.test(title))) return false;
    if (p.fallback) {
      if (claimedBySpecific(code)) return false;
      for (const o of paths) if (o.fallback && matchOcc(o, code)) return o === p;
    }
    return true;
  };

  /** Postings per path and per area (each posting counted once per area), from (code, title, count) groups. */
  const count = (groups: Iterable<{ code: string | null; title: string; n: number }>) => {
    const byPath: Record<string, number> = Object.fromEntries(paths.map((p) => [p.key, 0]));
    const byArea: Record<string, number> = Object.fromEntries(rules.areas.map((a) => [a.key, 0]));
    let inPaths = 0;
    for (const g of groups) {
      const hit = new Set<string>();
      for (const p of paths) {
        if (inPath(p, g.code, g.title)) {
          byPath[p.key] += g.n;
          hit.add(p.area);
        }
      }
      for (const a of hit) byArea[a] += g.n;
      if (hit.size) inPaths += g.n;
    }
    return { paths: byPath, areas: byArea, inPaths };
  };

  return { paths, inPath, count };
}
