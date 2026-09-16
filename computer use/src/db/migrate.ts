import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, withTransaction } from './pool';

const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Forward-only. Each file runs once, inside its own transaction, in name order. */
export async function migrate(log: (line: string) => void = () => {}): Promise<string[]> {
  await pool().query(`CREATE SCHEMA IF NOT EXISTS research;
    CREATE TABLE IF NOT EXISTS research.schema_migration (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Set((await pool().query<{ name: string }>(
    'SELECT name FROM research.schema_migration')).rows.map(row => row.name));
  const files = (await readdir(directory)).filter(file => file.endsWith('.sql')).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(directory, file), 'utf8');
    await withTransaction(async client => {
      await client.query(sql);
      await client.query('INSERT INTO research.schema_migration (name) VALUES ($1)', [file]);
    });
    ran.push(file);
    log(`[db] applied ${file}`);
  }
  if (!ran.length) log('[db] schema already current');
  return ran;
}
