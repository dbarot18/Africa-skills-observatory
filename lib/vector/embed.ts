/**
 * Text -> vector, behind one interface with two providers.
 *
 * Two providers because the two callers have opposite constraints:
 *
 *   local  `all-MiniLM-L6-v2` through ONNX. Free, offline, no key. This is what
 *          `scripts/embed-corpus.ts` uses to build the index, and what `next dev`
 *          uses so the whole feature works on a laptop with nothing configured.
 *          It drags in onnxruntime-node, which unpacks to ~211 MB — far too much
 *          for a serverless function, which is exactly why the second provider
 *          exists rather than being a nicety.
 *
 *   api    any OpenAI-compatible `POST /embeddings`. Small, fast to cold-start,
 *          needs a key. This is the recommended production configuration: at
 *          request time the copilot embeds ONE short question, so paying 211 MB
 *          of bundle to avoid one HTTP call is the wrong trade.
 *
 * Configuration is resolved fresh on every call rather than captured at module
 * load, following `lib/agent/model/config.ts`: a long-lived server must pick up a
 * rotated key without a restart, and it makes the surface testable by setting
 * `process.env`.
 *
 * DIMENSION MISMATCH IS A HARD ERROR, NEVER A DEGRADATION. Querying an index
 * built with model A using a vector from model B does not fail — it silently
 * returns confident, plausible, wrong neighbours. There is no downstream check
 * that could catch that, so it is caught here and at the store boundary.
 */

/**
 * The dimension the index is built at. 384 is `all-MiniLM-L6-v2`.
 *
 * Changing this requires a new migration, because the pgvector column is
 * declared `vector(384)`. `vectorStoreStatus()` in `./store.ts` reads the real
 * column width and reports a mismatch rather than letting the query run.
 */
export const EMBEDDING_DIM = 384;

export const LOCAL_MODEL = "Xenova/all-MiniLM-L6-v2";

/** Where the ONNX weights are cached. Gitignored; ~90 MB on first run. */
export const LOCAL_CACHE_DIR = "./.cache/transformers";

export type EmbedProvider = "local" | "api";

export type EmbedConfig = {
  provider: EmbedProvider;
  model: string;
  dim: number;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs: number;
  batchSize: number;
};

export type Embedder = {
  provider: EmbedProvider;
  model: string;
  dim: number;
  embed(texts: string[]): Promise<number[][]>;
};

function env(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value && value.trim()) return value.trim();
  }
  return undefined;
}

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

export class EmbedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbedError";
  }
}

/**
 * Which provider to use.
 *
 * An explicitly configured endpoint wins, because setting `EMBED_BASE_URL` and
 * then silently embedding locally would look exactly like the endpoint being
 * broken. With nothing set at all, local is the default so the feature works out
 * of the box.
 */
export function embedConfig(): EmbedConfig {
  const explicit = env("EMBED_PROVIDER")?.toLowerCase();
  const baseUrl = env("EMBED_BASE_URL")?.replace(/\/+$/, "");

  let provider: EmbedProvider;
  if (explicit === "local" || explicit === "api") provider = explicit;
  else if (explicit) {
    throw new EmbedError(`EMBED_PROVIDER="${explicit}" is not recognised. Use "local" or "api".`);
  } else provider = baseUrl ? "api" : "local";

  const dim = num("EMBED_DIM", EMBEDDING_DIM, 8, 8192);

  if (provider === "local") {
    const model = env("EMBED_MODEL") ?? LOCAL_MODEL;
    // MiniLM is 384-wide. Honouring a conflicting EMBED_DIM would produce vectors
    // that disagree with their own declared width.
    if (model === LOCAL_MODEL && dim !== EMBEDDING_DIM) {
      throw new EmbedError(
        `EMBED_DIM=${dim} conflicts with ${LOCAL_MODEL}, which produces ${EMBEDDING_DIM}-dimensional ` +
          `vectors. Either unset EMBED_DIM or configure a different EMBED_MODEL.`,
      );
    }
    return {
      provider,
      model,
      dim,
      timeoutMs: num("EMBED_TIMEOUT_MS", 120_000, 5_000, 600_000),
      batchSize: num("EMBED_BATCH_SIZE", 64, 1, 512),
    };
  }

  return {
    provider,
    model: env("EMBED_MODEL") ?? "text-embedding-3-small",
    dim,
    baseUrl: baseUrl ?? "https://api.openai.com/v1",
    apiKey: env("EMBED_API_KEY", "AI_API_KEY", "TINKER_API_KEY"),
    timeoutMs: num("EMBED_TIMEOUT_MS", 30_000, 5_000, 600_000),
    batchSize: num("EMBED_BATCH_SIZE", 128, 1, 2048),
  };
}

/**
 * Whether embedding is possible right now, and if not, precisely why.
 *
 * Mirrors `configurationProblem()` in the model client: the UI needs to
 * distinguish "not configured" from "broken", because the scope gate degrades to
 * its lexical tiers in the first case and that has to be visible rather than
 * silent.
 */
export function embeddingsAvailable(): { ok: boolean; problem?: string } {
  let config: EmbedConfig;
  try {
    config = embedConfig();
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }

  if (config.provider === "api" && !config.apiKey) {
    return {
      ok: false,
      problem:
        `No embeddings key. Set EMBED_API_KEY to reach ${config.model} at ${config.baseUrl}, ` +
        `or unset EMBED_BASE_URL to embed locally.`,
    };
  }

  if (config.provider === "local" && !localAvailable()) {
    return {
      ok: false,
      problem:
        "@huggingface/transformers is not installed, so local embedding is unavailable. " +
        "Install it, or set EMBED_BASE_URL to use a hosted embeddings endpoint.",
    };
  }

  return { ok: true };
}

function localAvailable(): boolean {
  try {
    require.resolve("@huggingface/transformers");
    return true;
  } catch {
    return false;
  }
}

/**
 * L2-normalise, always, whoever produced the vector.
 *
 * Both providers claim to return unit vectors, but normalising here makes cosine
 * similarity identical to a dot product for every code path — the snapshot
 * search, the guard checks and pgvector's `<=>` operator all then agree, and a
 * provider that quietly stops normalising cannot skew the thresholds the scope
 * eval calibrated.
 */
export function normalise(vector: number[]): number[] {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const magnitude = Math.sqrt(sum);
  if (!Number.isFinite(magnitude) || magnitude === 0) {
    throw new EmbedError("Embedding has zero or non-finite magnitude, so it cannot be compared.");
  }
  return vector.map((value) => value / magnitude);
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new EmbedError(
      `Cannot compare a ${a.length}-dimensional vector with a ${b.length}-dimensional one. ` +
        `This means two different embedding models were used; re-run scripts/embed-corpus.ts.`,
    );
  }
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return dot;
}

// ---------------------------------------------------------------------------
// local provider
// ---------------------------------------------------------------------------

/** The ONNX pipeline takes seconds to construct, so it is built once per process. */
let localPipeline: Promise<(texts: string[]) => Promise<number[][]>> | null = null;

function loadLocal(model: string): Promise<(texts: string[]) => Promise<number[][]>> {
  if (localPipeline) return localPipeline;

  localPipeline = (async () => {
    let transformers: typeof import("@huggingface/transformers");
    try {
      transformers = await import("@huggingface/transformers");
    } catch (error) {
      throw new EmbedError(
        `Could not load @huggingface/transformers for local embedding: ` +
          `${error instanceof Error ? error.message : String(error)}. ` +
          `Set EMBED_BASE_URL to use a hosted endpoint instead.`,
      );
    }

    transformers.env.cacheDir = LOCAL_CACHE_DIR;
    const pipe = await transformers.pipeline("feature-extraction", model, { dtype: "fp32" });

    return async (texts: string[]) => {
      const output = await pipe(texts, { pooling: "mean", normalize: true });
      return output.tolist() as number[][];
    };
  })().catch((error) => {
    // Do not cache a failure: a transient model download failure should be
    // retryable without restarting the process.
    localPipeline = null;
    throw error;
  });

  return localPipeline;
}

// ---------------------------------------------------------------------------
// api provider
// ---------------------------------------------------------------------------

async function embedViaApi(texts: string[], config: EmbedConfig): Promise<number[][]> {
  const url = `${config.baseUrl}/embeddings`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: config.model, input: texts, encoding_format: "float" }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new EmbedError(
        `Embeddings endpoint returned ${response.status} for ${config.model}: ${body.slice(0, 300)}`,
      );
    }

    const payload = (await response.json()) as {
      data?: { embedding?: number[]; index?: number }[];
    };
    const rows = payload.data;
    if (!Array.isArray(rows) || rows.length !== texts.length) {
      throw new EmbedError(
        `Embeddings endpoint returned ${Array.isArray(rows) ? rows.length : 0} vectors for ` +
          `${texts.length} inputs. The response shape is not OpenAI-compatible.`,
      );
    }

    // `index` is authoritative: the spec does not promise response order.
    const ordered: number[][] = new Array(texts.length);
    for (const [position, row] of rows.entries()) {
      const at = typeof row.index === "number" ? row.index : position;
      if (!Array.isArray(row.embedding)) {
        throw new EmbedError(`Embeddings response entry ${at} has no embedding array.`);
      }
      ordered[at] = row.embedding;
    }
    if (ordered.some((vector) => !vector)) {
      throw new EmbedError("Embeddings response skipped an index, so inputs cannot be matched to vectors.");
    }
    return ordered;
  } catch (error) {
    if (error instanceof EmbedError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new EmbedError(`Embeddings request timed out after ${config.timeoutMs}ms.`);
    }
    throw new EmbedError(
      `Embeddings request failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------

export function embedder(): Embedder {
  const config = embedConfig();

  return {
    provider: config.provider,
    model: config.model,
    dim: config.dim,

    async embed(texts: string[]): Promise<number[][]> {
      if (texts.length === 0) return [];
      if (texts.some((text) => typeof text !== "string")) {
        throw new EmbedError("Every input to embed() must be a string.");
      }

      // An empty string embeds to an arbitrary point that is nonetheless a valid
      // unit vector, so it would retrieve confident nonsense. Refuse it here
      // rather than let a blank curriculum evidence line poison the index.
      const blank = texts.findIndex((text) => text.trim() === "");
      if (blank !== -1) {
        throw new EmbedError(`Input ${blank} is empty. Empty text has no meaningful embedding.`);
      }

      const out: number[][] = [];
      for (let start = 0; start < texts.length; start += config.batchSize) {
        const batch = texts.slice(start, start + config.batchSize);
        const vectors =
          config.provider === "local"
            ? await (await loadLocal(config.model))(batch)
            : await embedViaApi(batch, config);

        for (const [offset, vector] of vectors.entries()) {
          if (vector.length !== config.dim) {
            throw new EmbedError(
              `${config.model} returned a ${vector.length}-dimensional vector but the index is built ` +
                `at ${config.dim}. Set EMBED_DIM=${vector.length} and re-run scripts/embed-corpus.ts ` +
                `(a pgvector migration is also needed), or configure a ${config.dim}-dimensional model.`,
            );
          }
          out[start + offset] = normalise(vector);
        }
      }
      return out;
    },
  };
}

/** Embed a single string. The scope gate's whole runtime cost. */
export async function embedOne(text: string): Promise<number[]> {
  const [vector] = await embedder().embed([text]);
  return vector;
}

// ---------------------------------------------------------------------------
// base64 float32 serialisation, for the committed snapshot
// ---------------------------------------------------------------------------

/**
 * Vectors are stored base64-encoded rather than as JSON number arrays.
 *
 * A 384-float array serialises to roughly 4 KB of JSON text but 2 KB of base64,
 * and parsing thousands of them as JSON numbers is measurably slower than one
 * `Buffer.from` per vector. At ~900 snapshot vectors that is the difference
 * between a 4 MB and a 1.4 MB file in the repo.
 */
export function encodeVector(vector: number[]): string {
  const floats = Float32Array.from(vector);
  return Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength).toString("base64");
}

export function decodeVector(encoded: string, expectedDim: number): number[] {
  const buffer = Buffer.from(encoded, "base64");
  if (buffer.byteLength !== expectedDim * 4) {
    throw new EmbedError(
      `Encoded vector is ${buffer.byteLength / 4} floats but ${expectedDim} were expected. ` +
        `The snapshot was built with a different model — re-run scripts/embed-corpus.ts.`,
    );
  }
  // Copy rather than view: base64 decoding gives no alignment guarantee, and an
  // unaligned Float32Array constructor throws.
  const aligned = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(aligned).set(buffer);
  return Array.from(new Float32Array(aligned));
}

/** pgvector's text input format, e.g. `[0.1,0.2]`. */
export function toPgVector(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
