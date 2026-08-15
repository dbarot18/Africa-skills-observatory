/**
 * Per-run store of tool results.
 *
 * Same constraint as `lib/agent/response-store.ts`, for the same reason: a tool
 * result can be large — `get_jobs` can return dozens of postings, a gap query
 * returns every skill row — and pasting all of it back into the conversation
 * burns the context the model needs to actually reason. So the full result is
 * kept here under a key and only a compact preview goes into the transcript.
 *
 * It is also the verifier's evidence base. Every number the model writes has to
 * appear in one of these results, so this store IS the set of things that are
 * true as far as an answer is concerned. Nothing else counts.
 *
 * Scoped per run, never module-global: two people asking questions at once must
 * not see each other's results, and a long-lived server must not accumulate
 * megabytes of dead answers.
 */

/** Preview length per tool result inside the conversation. */
export const PREVIEW_CHARS = 1200;

const MAX_ENTRIES = 40;
const MAX_TOTAL_BYTES = 4_000_000;

export type StoredResult = {
  /** Tool call id, so a rendered claim can point back at its evidence. */
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  /** Milliseconds the tool took, shown in the execution trace. */
  ms: number;
};

export class ResultStore {
  private entries = new Map<string, StoredResult>();
  private totalBytes = 0;

  put(value: StoredResult): { truncated: boolean } {
    const size = JSON.stringify(value.result ?? null).length;

    const existing = this.entries.get(value.id);
    if (existing) this.totalBytes -= JSON.stringify(existing.result ?? null).length;
    else if (this.entries.size >= MAX_ENTRIES) this.evictOldest();

    this.entries.set(value.id, value);
    this.totalBytes += size;

    let truncated = false;
    while (this.totalBytes > MAX_TOTAL_BYTES && this.entries.size > 1) {
      if (!this.evictOldest(value.id)) break;
      truncated = true;
    }
    return { truncated };
  }

  /** Drop the least recently written entry, never `keep`. */
  private evictOldest(keep?: string): boolean {
    for (const key of this.entries.keys()) {
      if (key === keep) continue;
      this.totalBytes -= JSON.stringify(this.entries.get(key)?.result ?? null).length;
      this.entries.delete(key);
      return true;
    }
    return false;
  }

  get(id: string): StoredResult | undefined {
    return this.entries.get(id);
  }

  /** Every result, in call order — the verifier's evidence base and the trace. */
  all(): StoredResult[] {
    return [...this.entries.values()];
  }

  ids(): string[] {
    return [...this.entries.keys()];
  }

  bytes(): number {
    return this.totalBytes;
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }
}

/**
 * What the model sees for a tool result: the whole thing when it is small, and a
 * truncated view plus its key when it is not.
 *
 * Arrays are cut by ELEMENT rather than by character, and the omitted count is
 * stated. Slicing serialised JSON mid-string would hand the model malformed data
 * it might then quote a broken number out of.
 */
export function previewResult(result: unknown, id: string): unknown {
  const full = JSON.stringify(result ?? null);
  if (full.length <= PREVIEW_CHARS) return result;

  if (Array.isArray(result)) {
    const kept: unknown[] = [];
    let used = 0;
    for (const item of result) {
      const size = JSON.stringify(item ?? null).length;
      if (used + size > PREVIEW_CHARS && kept.length > 0) break;
      kept.push(item);
      used += size;
    }
    return {
      result_id: id,
      showing: kept.length,
      of: result.length,
      omitted: result.length - kept.length,
      note: `Truncated for context. ${result.length - kept.length} more row(s) exist and are counted in any total this tool reported.`,
      rows: kept,
    };
  }

  if (result && typeof result === "object") {
    // Keep whole top-level fields, dropping the largest ones first, so every
    // field the model does see is intact and quotable.
    const fields = Object.entries(result as Record<string, unknown>)
      .map(([key, value]) => ({ key, value, size: JSON.stringify(value ?? null).length }))
      .sort((a, b) => a.size - b.size);

    const kept: Record<string, unknown> = {};
    const dropped: string[] = [];
    let used = 0;
    for (const field of fields) {
      if (used + field.size > PREVIEW_CHARS) {
        dropped.push(field.key);
        continue;
      }
      kept[field.key] = field.value;
      used += field.size;
    }
    return dropped.length
      ? { ...kept, result_id: id, omitted_fields: dropped, note: "Large fields omitted for context." }
      : kept;
  }

  return { result_id: id, truncated: full.slice(0, PREVIEW_CHARS) };
}
