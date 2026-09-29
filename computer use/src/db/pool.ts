import { Pool, type PoolClient } from 'pg';

let shared: Pool | undefined;

/** Never log a connection string: it carries the database password. */
export function redactDsn(dsn: string): string {
  try { const url = new URL(dsn); if (url.password) url.password = '***'; return url.toString(); }
  catch { return '[unparseable connection string]'; }
}

export function connectionString(): string {
  const dsn = process.env.RESEARCH_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!dsn) throw new Error('DATABASE_URL (or RESEARCH_DATABASE_URL) is required');
  return dsn;
}

export function pool(): Pool {
  if (shared) return shared;
  shared = new Pool({
    connectionString: connectionString(),
    max: Number(process.env.RESEARCH_DB_POOL ?? 8),
    connectionTimeoutMillis: 10_000,
    idle_in_transaction_session_timeout: 30_000,
    statement_timeout: 30_000,
  });
  // A pool error with no listener crashes the process; a research run should
  // surface the failure and keep its other workers alive instead.
  shared.on('error', error => console.error('[db] idle client error:', error.message));
  return shared;
}

export async function withTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (!shared) return;
  const closing = shared; shared = undefined;
  await closing.end();
}
