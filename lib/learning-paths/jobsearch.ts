/**
 * Finding the jobs a new path is for from what faculty type ("Software Tester", "Testing", "Cybersecurity"):
 * the dashboard's own posting titles say which O*NET occupations those jobs were classified into, so faculty
 * tick real jobs with live counts instead of O*NET codes or title rules.
 */
import { makeMatcher } from "../learning-paths-match";
import { rulesFor, type Content } from "./content";
import { ONET } from "./signals";

type Group = { code: string; title: string; n: number };

const STOP = new Set(["and", "or", "of", "the", "for", "in", "a", "an", "to", "with", "path", "paths", "job", "jobs", "career", "careers", "role", "roles"]);
const SUFFIXES: [string, number][] = [["ings", 3], ["ing", 3], ["ers", 3], ["ment", 4], ["ions", 5], ["ion", 5], ["ies", 4], ["er", 3], ["s", 3]];
/** what may follow a whole word: nurse → nurses, nursing; analyst → analysts; finance → financial. Not nursery, not Salesforce. */
const INFLECT = new Set(["", "s", "es", "d", "ed", "r", "rs", "er", "ers", "ing", "ings", "al", "ial"]);

/**
 * One typed word. A word cut back from a suffix (testing → test, management → manage) matches any title word it
 * starts (tester, managers); a whole word matches only its own forms. Two letters (qa, hr, it) match only themselves.
 */
export type Term = { text: string; bases: string[]; prefix: boolean };

export function term(word: string): Term {
  const w = word.toLowerCase();
  if (w.length <= 2) return { text: w, bases: [w], prefix: false };
  for (const [suffix, min] of SUFFIXES) {
    if (!w.endsWith(suffix) || w.length - suffix.length < min) continue;
    const s = w.slice(0, -suffix.length);
    return suffix === "s" ? { text: s, bases: [s, w], prefix: false } : { text: s, bases: [s], prefix: true };
  }
  return { text: w, bases: w.endsWith("e") ? [w, w.slice(0, -1)] : [w], prefix: false };
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9+#]+/).filter(Boolean);

/** The words of what was typed that say something ("QA & Software Testing" → qa, software, test). */
export function queryTerms(q: string): Term[] {
  const out: Term[] = [];
  for (const w of wordsOf(q)) if (!STOP.has(w)) { const t = term(w); if (!out.some((x) => x.text === t.text)) out.push(t); }
  return out;
}

/** How many terms a title has; a long term may also sit inside a compound ("cybersecurity" in "Cyber Security"). */
export function matchedTerms(terms: Term[], title: string): number {
  const words = wordsOf(title), squashed = title.toLowerCase().replace(/[^a-z0-9]/g, "");
  let n = 0;
  for (const t of terms) {
    const hit = words.some((w) => (t.prefix ? w.startsWith(t.text) : t.bases.some((b) => w.startsWith(b) && INFLECT.has(w.slice(b.length)))));
    if (hit || (t.text.length >= 6 && squashed.includes(t.text))) n++;
  }
  return n;
}

export type JobMatch = {
  code: string;
  /** the O*NET occupation the postings are classified into */
  title: string;
  /** live postings in the occupation: what a path built on it holds */
  postings: number;
  /** of them, postings whose own title matched what was typed */
  matching: number;
  /** a few of those posting titles */
  examples: string[];
  /** the active path that holds most of the occupation's postings now; own: it is that path's own occupation */
  now: { key: string; name: string; area: string; n: number; own: boolean } | null;
  /** for a path's own jobs: this occupation's postings in that path */
  here?: number;
};

/** A title filter in plain words: "full.?stack|front.?end|\\bweb\\b" → full stack, front end, web. */
export function filterWords(title: string | null | undefined): string[] {
  if (!title) return [];
  const body = title.replace(/^\\b\(\?:(.*)\)$/, "$1");
  return [...new Set(body.split("|").map((w) => w.replace(/\\b|\(\?:|[()^$]/g, "").replace(/\\s[+*]?|\.\?|\.\*/g, " ")
    .replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim()).filter(Boolean))];
}

export function jobSearch(content: Content, groups: Group[]) {
  const m = makeMatcher(rulesFor(content));
  const names = Object.fromEntries(content.paths.map((p) => [p.key, p.name]));   // faculty may have renamed a path
  const byCode = new Map<string, Group[]>();
  for (const g of groups) (byCode.get(g.code) ?? byCode.set(g.code, []).get(g.code)!).push(g);
  const total = (code: string) => (byCode.get(code) ?? []).reduce((s, g) => s + g.n, 0);

  function describe(code: string, matched: Group[] = []): JobMatch {
    const all = byCode.get(code) ?? [];
    const inPath = new Map<string, number>();
    for (const g of all) for (const p of m.paths) if (m.inPath(p, g.code, g.title)) inPath.set(p.key, (inPath.get(p.key) ?? 0) + g.n);
    const top = [...inPath.entries()].sort((a, b) => b[1] - a[1])[0];
    const p = top && m.paths.find((x) => x.key === top[0]);
    const postings = total(code);
    const seen = new Set<string>(), examples: string[] = [];
    for (const g of [...(matched.length ? matched : all)].sort((a, b) => b.n - a.n)) {
      const k = g.title.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k); examples.push(g.title.trim());
      if (examples.length === 3) break;
    }
    return {
      code, title: ONET.occupations[code]?.title ?? code, postings, matching: matched.reduce((s, g) => s + g.n, 0), examples,
      now: p ? { key: p.key, name: names[p.key] ?? p.name, area: p.area, n: top[1], own: !p.fallback && top[1] >= 0.8 * postings } : null,
    };
  }

  /** The occupations behind the jobs a phrase names, most matching postings first. */
  function search(q: string, limit = 6): { matches: JobMatch[]; partial: boolean } {
    const text = q.trim();
    if (/^\d{2}-\d{0,4}(?:\.\d{0,2})?$/.test(text)) {
      const codes = Object.keys(ONET.occupations).filter((c) => c.startsWith(text));
      return { matches: codes.map((c) => describe(c)).sort((a, b) => b.postings - a.postings).slice(0, limit), partial: false };
    }
    const terms = queryTerms(text);
    if (!terms.length) return { matches: [], partial: false };
    const k = terms.length, scored = groups.map((g) => ({ g, n: matchedTerms(terms, g.title) }));
    // every word; with three or more words, all but one when no title has every word
    let need = k, hits = scored.filter((x) => x.n >= need);
    if (!hits.length && k >= 3) { need = k - 1; hits = scored.filter((x) => x.n >= need); }
    const matchedBy = new Map<string, Group[]>();
    for (const { g } of hits) (matchedBy.get(g.code) ?? matchedBy.set(g.code, []).get(g.code)!).push(g);
    // O*NET's own occupation title naming every word, even with few postings
    for (const [code, o] of Object.entries(ONET.occupations)) if (!matchedBy.has(code) && matchedTerms(terms, o.title) === k && total(code) > 0) matchedBy.set(code, []);
    const matches = [...matchedBy.entries()].map(([code, gs]) => describe(code, gs))
      .sort((a, b) => b.matching - a.matching || b.postings - a.postings).slice(0, limit);
    return { matches, partial: need < k };
  }

  /** The jobs a path counts now, most postings first, each with its postings in the path. */
  function pathJobs(key: string): JobMatch[] {
    const mine = m.paths.find((p) => p.key === key);
    if (!mine) return [];
    const by = new Map<string, Group[]>();
    for (const g of groups) if (m.inPath(mine, g.code, g.title)) (by.get(g.code) ?? by.set(g.code, []).get(g.code)!).push(g);
    return [...by.entries()].map(([code, gs]) => ({ ...describe(code, gs), here: gs.reduce((s, g) => s + g.n, 0) }))
      .sort((a, b) => (b.here ?? 0) - (a.here ?? 0) || a.code.localeCompare(b.code));
  }

  return { search, describe, pathJobs };
}
