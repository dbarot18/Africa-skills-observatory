/**
 * Per-run store of fetched response bodies.
 *
 * This is the single most important constraint in the whole agent design. A job
 * board's HTML is 100KB-1MB; feeding it back as a tool result blows the request
 * frame and the context window, and the agent stops being able to read real
 * pages at all. So `http_request` stashes the body here under a caller-chosen
 * `store_key` and returns only a short preview; the parse tools then read from
 * the store by key. Nothing large ever enters the conversation.
 *
 * Scoped per run rather than module-global: two concurrent parses (a sync
 * fallback and someone using the URL box) must not see each other's keys, and a
 * long-lived process must not accumulate megabytes of dead HTML.
 */

/** Preview length returned inline. Enough to see the shape, small enough to be free. */
export const PREVIEW_CHARS = 2000;

const MAX_ENTRIES = 40;
const MAX_ENTRY_BYTES = 4_000_000;

/**
 * Ceiling across ALL entries in one run.
 *
 * The per-entry cap alone allowed 40 x 4MB = 160MB per store, and stores are per
 * run: a sync at AI_SYNC_CONCURRENCY=2 plus somebody using /parser is three live
 * runs at once. That is fine on a dev box and not fine in a small container, so
 * the total is bounded too and the oldest bodies are evicted to stay inside it.
 */
const MAX_TOTAL_BYTES = 24_000_000;

export type StoredResponse = {
  url: string;
  status: number;
  text: string;
  json: unknown | null;
  contentType: string | null;
};

export class ResponseStore {
  private entries = new Map<string, StoredResponse>();
  private totalBytes = 0;

  put(key: string, value: StoredResponse): { truncated: boolean } {
    let text = value.text;
    let truncated = false;
    if (text.length > MAX_ENTRY_BYTES) {
      text = text.slice(0, MAX_ENTRY_BYTES);
      truncated = true;
    }

    // Oldest-out rather than rejecting the write: a run that paginates past the
    // cap should keep working on recent pages, not fail outright.
    const existing = this.entries.get(key);
    if (existing) this.totalBytes -= existing.text.length;
    else if (this.entries.size >= MAX_ENTRIES) this.evictOldest();

    this.entries.set(key, { ...value, text });
    this.totalBytes += text.length;

    // Then trim by total size, always keeping the body just written — evicting it
    // would make the store silently drop the page the agent is about to read.
    while (this.totalBytes > MAX_TOTAL_BYTES && this.entries.size > 1) {
      if (!this.evictOldest(key)) break;
    }

    return { truncated };
  }

  /** Drop the least recently written entry, never `keep`. Returns false if none. */
  private evictOldest(keep?: string): boolean {
    for (const candidate of this.entries.keys()) {
      if (candidate === keep) continue;
      this.totalBytes -= this.entries.get(candidate)?.text.length ?? 0;
      this.entries.delete(candidate);
      return true;
    }
    return false;
  }

  get(key: string): StoredResponse | undefined {
    return this.entries.get(key);
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  /** Live byte total, for the memory assertions in the checks. */
  bytes(): number {
    return this.totalBytes;
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }
}
