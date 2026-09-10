/**
 * Build the copilot's vector indexes.
 *
 *   npx tsx scripts/embed-corpus.ts --snapshot   rebuild lib/copilot/vector/snapshot.json
 *   npx tsx scripts/embed-corpus.ts --jobs       embed postings into pgvector
 *   npx tsx scripts/embed-corpus.ts --stats      report what exists, embed nothing
 *   npx tsx scripts/embed-corpus.ts              --snapshot and --jobs
 *
 * Two targets because the two corpora have different lifecycles, which is the
 * whole storage split: the snapshot is derived from files under version control
 * and is committed, so it must be rebuilt when those files change; the postings
 * index is derived from database rows and must be rebuilt after a sync.
 *
 * `--jobs` is incremental. It only sends postings whose embedded text has changed
 * or whose vector came from a different model, so re-running it after a sync costs
 * roughly the number of new postings rather than the whole table.
 */

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import "dotenv/config";

import { buildCorpus, corpusHash, type CorpusDoc } from "@/lib/copilot/vector/corpus";
import { embedConfig, embedder, encodeVector } from "@/lib/vector/embed";
import { postingText, vectorStoreStatus } from "@/lib/vector/store";
import {
  deleteEmbeddingsForOtherModels,
  findJobsNeedingEmbedding,
  upsertJobEmbeddings,
} from "@/lib/vector/ingest";
import { prisma } from "@/lib/prisma";

const SNAPSHOT_PATH = resolve(process.cwd(), "lib/copilot/vector/snapshot.json");

const args = process.argv.slice(2);
const wantSnapshot = args.includes("--snapshot") || (!args.includes("--jobs") && !args.includes("--stats"));
const wantJobs = args.includes("--jobs") || (!args.includes("--snapshot") && !args.includes("--stats"));
const statsOnly = args.includes("--stats");

function log(message: string): void {
  console.log(message);
}

function progress(done: number, total: number, label: string): void {
  const pct = total === 0 ? 100 : Math.floor((done / total) * 100);
  process.stdout.write(`\r  ${label}: ${done}/${total} (${pct}%)   `);
  if (done >= total) process.stdout.write("\n");
}

async function buildSnapshot(): Promise<void> {
  const config = embedConfig();
  log(`\n▸ Snapshot — ${config.provider} provider, ${config.model}, ${config.dim} dims`);

  const docs: CorpusDoc[] = buildCorpus();
  const byKind = docs.reduce<Record<string, number>>((acc, doc) => {
    acc[doc.kind] = (acc[doc.kind] ?? 0) + 1;
    return acc;
  }, {});
  log(`  ${docs.length} documents: ${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(", ")}`);

  const embed = embedder();
  const vectors: number[][] = [];
  const BATCH = 64;
  for (let start = 0; start < docs.length; start += BATCH) {
    const batch = docs.slice(start, start + BATCH);
    vectors.push(...(await embed.embed(batch.map((doc) => doc.text))));
    progress(Math.min(start + BATCH, docs.length), docs.length, "embedding");
  }

  const snapshot = {
    version: 1,
    model: embed.model,
    dim: embed.dim,
    corpusHash: corpusHash(docs),
    // No timestamp: it would make every rebuild a diff even when nothing changed,
    // and the corpus hash already answers "is this current".
    builtBy: "scripts/embed-corpus.ts --snapshot",
    entries: docs.map((doc, index) => ({
      id: doc.id,
      kind: doc.kind,
      text: doc.text,
      meta: doc.meta,
      vector: encodeVector(vectors[index]),
    })),
  };

  writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(snapshot, null, 0)}\n`, "utf8");

  const kb = Math.round(JSON.stringify(snapshot).length / 1024);
  log(`  wrote lib/copilot/vector/snapshot.json — ${kb} KB, hash ${snapshot.corpusHash}`);
}

async function embedJobs(): Promise<void> {
  const config = embedConfig();
  log(`\n▸ Postings — ${config.provider} provider, ${config.model}, ${config.dim} dims`);

  // Fail before spending money on embeddings if the destination cannot accept them.
  const status = await vectorStoreStatus();
  if (!status.ready && status.reason !== "empty" && status.reason !== "model-mismatch") {
    log(`  ✗ ${status.problem}`);
    process.exitCode = 1;
    return;
  }

  const pending = await findJobsNeedingEmbedding(config.model);
  const total = await prisma.job.count();
  log(`  ${pending.length} of ${total} postings need embedding`);

  if (pending.length === 0) {
    log("  nothing to do");
  } else {
    const embed = embedder();
    const BATCH = 64;
    let written = 0;

    for (let start = 0; start < pending.length; start += BATCH) {
      const batch = pending.slice(start, start + BATCH);
      const texts = batch.map((job) => postingText(job));
      const vectors = await embed.embed(texts);

      written += await upsertJobEmbeddings(
        batch.map((job, index) => ({ jobId: job.id, text: texts[index], vector: vectors[index] })),
        embed.model,
        embed.dim,
      );
      progress(Math.min(start + BATCH, pending.length), pending.length, "embedding");
    }
    log(`  upserted ${written} rows`);

    // Only after the new model's rows are all in place — otherwise a crash
    // mid-run would leave the table empty rather than merely mixed.
    const dropped = await deleteEmbeddingsForOtherModels(embed.model);
    if (dropped > 0) log(`  dropped ${dropped} rows from superseded models`);
  }

  const after = await vectorStoreStatus();
  log(after.ready ? `  ✓ ready — ${after.rows.toLocaleString()} rows` : `  ✗ ${after.problem}`);
}

async function stats(): Promise<void> {
  const config = embedConfig();
  log(`\n▸ Configuration`);
  log(`  provider ${config.provider}, model ${config.model}, dim ${config.dim}`);
  if (config.baseUrl) log(`  endpoint ${config.baseUrl}`);

  const { snapshotMeta, snapshotReady } = await import("@/lib/copilot/vector/index");
  const meta = snapshotMeta();
  log(`\n▸ Snapshot`);
  if (!snapshotReady()) {
    log("  not built — run with --snapshot");
  } else {
    const live = corpusHash();
    log(`  ${meta.count} entries, ${meta.model}, ${meta.dim} dims`);
    log(
      meta.corpusHash === live
        ? `  ✓ current (hash ${live})`
        : `  ✗ STALE — snapshot ${meta.corpusHash}, source ${live}. Re-run with --snapshot.`,
    );
    if (meta.corpusHash !== live) process.exitCode = 1;
  }

  log(`\n▸ Postings index`);
  const status = await vectorStoreStatus();
  log(status.ready ? `  ✓ ready — ${status.rows.toLocaleString()} rows` : `  ✗ ${status.reason}: ${status.problem}`);
}

async function main(): Promise<void> {
  if (statsOnly) {
    await stats();
  } else {
    if (wantSnapshot) await buildSnapshot();
    if (wantJobs) await embedJobs();
  }
  await prisma.$disconnect().catch(() => {});
}

main().catch(async (error) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : String(error)}`);
  await prisma.$disconnect().catch(() => {});
  process.exitCode = 1;
});
