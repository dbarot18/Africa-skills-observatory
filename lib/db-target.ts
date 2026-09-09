/**
 * Says which database a script is about to read or write, in its own output.
 *
 * `DATABASE_URL` is whatever the environment happens to hold: production Neon in
 * GitHub Actions, and a local Docker Postgres in a developer `.env` — the two are
 * a single unset variable apart, and nothing in a query result distinguishes
 * them. That gap has already caused a real error: an audit was run, calibrated
 * and a `--apply` cleanup executed against `localhost:5432` while every report of
 * it said "production Neon". The rows cleared were the local copies; production
 * still held the bad ones, and the mistake only surfaced when CI ran the same
 * audit and returned different ids for the same postings.
 *
 * .env.example already warns about exactly this ("so those scripts cannot
 * silently report on your local Docker database — or, worse, so a local command
 * cannot accidentally write to production"). A warning in a file nobody re-reads
 * is not a control. Printing the target on every run is, because it makes the
 * claim and the connection impossible to state separately.
 *
 * Credentials are never included — host, port and database name only.
 */

export type DbTarget = {
  /** "host:port/database", safe to print and to paste into a report. */
  label: string;
  /** True when this is unmistakably a developer machine, not a deployment. */
  isLocal: boolean;
};

/**
 * Parses a Postgres connection string into something printable.
 *
 * Never throws: a script's identifying banner must not be the thing that breaks
 * it, so an unparseable URL degrades to a label saying so.
 */
export function describeDbTarget(connectionString: string | undefined): DbTarget {
  if (!connectionString) return { label: "(DATABASE_URL not set)", isLocal: false };
  try {
    const u = new URL(connectionString);
    const host = u.hostname;
    const port = u.port || "5432";
    const database = u.pathname.replace(/^\//, "") || "(default)";
    return {
      label: `${host}:${port}/${database}`,
      isLocal: host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]",
    };
  } catch {
    return { label: "(unparseable DATABASE_URL)", isLocal: false };
  }
}

/**
 * One line naming the target, with local explicitly called out. Deliberately
 * loud for the local case: reading a local copy is legitimate and common, but
 * mistaking it for production is the failure this module exists to prevent.
 */
export function dbTargetBanner(connectionString: string | undefined): string {
  const { label, isLocal } = describeDbTarget(connectionString);
  return isLocal
    ? `Database: ${label}  ← LOCAL, not the deployed database`
    : `Database: ${label}`;
}
