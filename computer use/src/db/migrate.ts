import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, withTransaction } from './pool';

const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * An arbitrary constant identifying this project's migration lock.
 *
 * Advisory locks are just numbers in a global namespace, so the value only has
 * to be unlikely to collide with another application sharing the database.
 */
const MIGRATION_LOCK = 8_242_119;

/**
 * Forward-only. Each file runs once, inside its own transaction, in name order.
 *
 * Serialised across PROCESSES with a session advisory lock, not only within
 * one. On a server the UI container and the backfill container start within
 * milliseconds of each other and both call this; against a fresh database both
 * would read an empty schema_migration, both would decide every file still
 * needed running, and the loser would die on a duplicate key or an "already
 * exists" error — taking a ten-hour run down before it had researched anything.
 *
 * The lock is held on one dedicated connection for the whole loop rather than
 * per-transaction, because the gap BETWEEN two migrations is exactly where the
 * other process would slip in.
 */
export async function migrate(log: (line: string) => void = () => {}): Promise<string[]> {
  const client = await pool().connect();
  try {
    // Blocks rather than failing: the other process is seconds away from
    // finishing, and the correct behaviour is to wait and then find there is
    // nothing left to do.
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);

    await client.query(`CREATE SCHEMA IF NOT EXISTS research;
      CREATE TABLE IF NOT EXISTS research.schema_migration (
        name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    // Read the applied set only AFTER the lock is held, or the wait was pointless.
    const applied = new Set((await client.query<{ name: string }>(
      'SELECT name FROM research.schema_migration')).rows.map(row => row.name));
    const files = (await readdir(directory)).filter(file => file.endsWith('.sql')).sort();
    const ran: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(directory, file), 'utf8');
      await withTransaction(async transaction => {
        await transaction.query(sql);
        await transaction.query('INSERT INTO research.schema_migration (name) VALUES ($1)', [file]);
      });
      ran.push(file);
      log(`[db] applied ${file}`);
    }
    if (!ran.length) log('[db] schema already current');
    return ran;
  } finally {
    // Releasing explicitly rather than relying on the connection closing: this
    // client goes back to a pool and may be reused while still holding the lock.
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}
