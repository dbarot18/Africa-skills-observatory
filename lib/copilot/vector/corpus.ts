/**
 * The documents that go into the committed snapshot, built deterministically from
 * the repo's own source files.
 *
 * Two callers, and the split matters:
 *
 *   scripts/embed-corpus.ts  builds these, embeds them, writes the snapshot.
 *   scripts/check-copilot-*  builds these and compares the hash to the snapshot's.
 *
 * So a curriculum edit in `lib/syllabus-data.ts` that is not followed by a
 * re-index makes the freshness check fail loudly, rather than leaving a retrieval
 * index quietly describing last month's curriculum. This is the same reasoning as
 * the "semantic layer stays in sync with code" check — a stale index, like a stale
 * prompt, is invisible at runtime.
 *
 * Everything here is derived from files under version control. Anything derived
 * from DATABASE ROWS belongs in pgvector instead (`lib/vector/store.ts`), because
 * it changes on every sync and cannot be committed. That is the whole storage
 * split.
 */

import { createHash } from "node:crypto";
import { COUNTRY_CURRICULA, totalSupplyWeight } from "@/lib/syllabus-data";
import { DATA_SOURCES, METRIC_GLOSSARY } from "@/lib/data-sources";
import { MEASURES } from "@/lib/copilot/semantics";
import { qualificationLevelOf } from "@/lib/curriculum-countries";
import { SCOPE_ANCHORS, GUARD_ANCHORS } from "@/lib/copilot/vector/anchors";

export type CorpusKind = "scope" | "guard" | "glossary" | "curriculum";

export type CorpusDoc = {
  /** Stable across rebuilds, so a snapshot diff is readable. */
  id: string;
  kind: CorpusKind;
  /** The string that gets embedded. */
  text: string;
  /**
   * Everything the tool has to render alongside a hit. For curriculum docs this
   * carries `supplyUnit`, `weighting`, `granularity` and qualification level, so
   * invariants 6, 11 and 12 cannot be violated by a retrieval that dropped them.
   */
  meta: Record<string, unknown>;
};

// ---------------------------------------------------------------------------

function scopeDocs(): CorpusDoc[] {
  return SCOPE_ANCHORS.map((anchor, index) => ({
    id: `scope:${index}`,
    kind: "scope" as const,
    text: anchor.text,
    meta: { label: anchor.label, category: anchor.category },
  }));
}

function guardDocs(): CorpusDoc[] {
  return GUARD_ANCHORS.map((anchor, index) => ({
    id: `guard:${index}`,
    kind: "guard" as const,
    text: anchor.text,
    meta: { guardKind: anchor.kind },
  }));
}

/**
 * Metric definitions, labour-market terms, and source provenance.
 *
 * This is what makes the glossary/methodology/provenance half of the scope line
 * answerable at all: those questions have no figure, so no metric tool serves
 * them, and before this the copilot could only abstain on "what does gapIndex
 * mean?" — a question it plainly ought to answer.
 */
function glossaryDocs(): CorpusDoc[] {
  const docs: CorpusDoc[] = [];

  for (const { name, definition } of MEASURES) {
    docs.push({
      id: `glossary:measure:${name}`,
      kind: "glossary",
      // The term is repeated because a bare definition embeds far from the word
      // a user would type. "What does gapScore mean" has to land on this doc.
      text: `${name}. What does ${name} mean? ${definition}`,
      meta: { term: name, group: "measure", definition },
    });
  }

  for (const [key, { term, meaning }] of Object.entries(METRIC_GLOSSARY)) {
    docs.push({
      id: `glossary:term:${key}`,
      kind: "glossary",
      text: `${term} (${key}). What does ${term} mean? ${meaning}`,
      meta: { term, group: "labour-market", definition: meaning },
    });
  }

  for (const source of DATA_SOURCES) {
    const parts = [
      `${source.title}. Data source, ${source.kind}.`,
      source.summary,
      `Powers: ${source.powers.join("; ")}.`,
      `Refresh: ${source.refresh}`,
    ];
    if (source.caveat) parts.push(`Caveat: ${source.caveat}`);
    if (source.feeds) parts.push(`Feeds the ${source.feeds} side.`);

    docs.push({
      id: `glossary:source:${source.id}`,
      kind: "glossary",
      text: parts.join(" "),
      meta: {
        term: source.title,
        group: "provenance",
        sourceId: source.id,
        // A relative path is a route on this site; only an absolute URL is an
        // external document, and CLAUDE.md rule 2 means we never synthesise one.
        verifyUrl: source.verifyUrl,
        verifyLabel: source.verifyLabel,
        feeds: source.feeds ?? null,
        curriculumCountry: source.curriculumCountry ?? null,
        caveat: source.caveat ?? null,
      },
    });
  }

  return docs;
}

/**
 * Curriculum evidence — the richest natural-language corpus in the repo, and the
 * one case `lib/copilot/resolve.ts` itself flagged as a legitimate reason to
 * revisit embeddings ("semantic search over curriculum evidence prose").
 *
 * Every doc carries its country's unit, weighting, granularity and qualification
 * level. A retrieval that returned the evidence sentence alone would invite
 * exactly the cross-country and cross-level comparisons invariants 6 and 12
 * forbid, so the metadata travels with the text and the tool renders it.
 */
function curriculumDocs(): CorpusDoc[] {
  const docs: CorpusDoc[] = [];

  for (const [country, curriculum] of Object.entries(COUNTRY_CURRICULA)) {
    const total = totalSupplyWeight(curriculum);
    const level = qualificationLevelOf(country);

    const base = {
      country,
      source: curriculum.source,
      supplyUnit: curriculum.supplyUnit,
      weighting: curriculum.weighting,
      granularity: curriculum.granularity,
      qualificationLevel: level,
      totalPrograms: curriculum.totalPrograms,
    };

    // One doc for the country itself, so "where does Rwanda's curriculum come
    // from" retrieves the source rather than an arbitrary module line.
    docs.push({
      id: `curriculum:${country}:_source`,
      kind: "curriculum",
      text:
        `${country} curriculum source: ${curriculum.source}. ` +
        `Measured in ${curriculum.supplyUnit} at ${curriculum.granularity} level, ` +
        `${curriculum.weighting}, qualification level ${level}. ` +
        `${curriculum.totalPrograms} ${curriculum.programUnitPlural ?? `${curriculum.programUnit}s`}: ` +
        `${curriculum.programNames?.join("; ") ?? "not enumerated"}.`,
      meta: { ...base, docType: "source", totalWeight: total },
    });

    for (const entry of curriculum.curriculum) {
      const evidence = entry.evidence.filter((line) => line.trim() !== "");
      if (evidence.length === 0) continue;

      docs.push({
        id: `curriculum:${country}:${entry.skill}`,
        kind: "curriculum",
        text: `${entry.skill} in the ${country} curriculum. ${evidence.join(" ")}`,
        meta: {
          ...base,
          docType: "entry",
          skill: entry.skill,
          // Null weight is meaningful: presence-only, or stated-but-unweighted.
          // It must not become 0 (CLAUDE.md rule 5).
          weight: entry.weight,
          supplyPct:
            entry.weight !== null && total > 0
              ? Math.round((entry.weight / total) * 1000) / 10
              : null,
          evidence,
        },
      });
    }
  }

  return docs;
}

// ---------------------------------------------------------------------------

export function buildCorpus(): CorpusDoc[] {
  const docs = [...scopeDocs(), ...guardDocs(), ...glossaryDocs(), ...curriculumDocs()];

  // A duplicate id would make the snapshot's map silently lose a document.
  const seen = new Set<string>();
  for (const doc of docs) {
    if (seen.has(doc.id)) throw new Error(`Duplicate corpus id: ${doc.id}`);
    seen.add(doc.id);
    if (doc.text.trim() === "") throw new Error(`Corpus doc ${doc.id} has empty text.`);
  }

  return docs;
}

/**
 * Fingerprint of the corpus content, ignoring vector values.
 *
 * Over ids and text only: a metadata-only change (say, adding a caveat field)
 * does not alter what was embedded, so it should not invalidate the vectors. A
 * changed or added `text` must.
 */
export function corpusHash(docs: CorpusDoc[] = buildCorpus()): string {
  const hash = createHash("sha256");
  for (const doc of [...docs].sort((a, b) => a.id.localeCompare(b.id))) {
    hash.update(doc.id);
    hash.update(" ");
    hash.update(doc.text);
    hash.update(" ");
  }
  return hash.digest("hex").slice(0, 32);
}
