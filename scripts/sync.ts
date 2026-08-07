import "dotenv/config";
import { syncAllJobSources } from "../lib/sync-jobs";

async function run() {
  const startedAt = Date.now();
  // Sources log their own start/finish; this brackets them so a CI log shows
  // activity immediately rather than nothing until the very last source lands.
  console.log(`[sync] starting all sources at ${new Date().toISOString()}`);
  const result = await syncAllJobSources(300);
  const mins = ((Date.now() - startedAt) / 60_000).toFixed(1);
  console.log(
    `[sync] completed in ${mins} min. Inserted: ${result.inserted}, Updated: ${result.updated}`,
  );
}

run().catch((error) => {
  console.error("Sync failed", error);
  process.exit(1);
});
