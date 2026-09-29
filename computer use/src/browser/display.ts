/**
 * Where a Chrome launched by this process can actually draw, and what it needs
 * in order to start at all on a server.
 *
 * On a laptop none of this applies: macOS has a window server, /dev/shm is
 * large, and Chrome's sandbox works. On EC2 all three are different, and each
 * difference fails in its own confusing way — a headed Chrome with no DISPLAY
 * exits immediately, a sandboxed Chrome in a container dies before the first
 * navigation, and a small /dev/shm crashes tabs several minutes into a run
 * rather than at startup. Every check below exists because the failure it
 * prevents is silent or misattributed.
 */
import { existsSync, statfsSync } from 'node:fs';

/**
 * A container runtime, as opposed to an ordinary Linux host.
 *
 * Docker writes /.dockerenv; most Kubernetes runtimes do not, so the env var is
 * the explicit escape hatch and is what the Dockerfile sets.
 */
export function inContainer(): boolean {
  return process.env.RESEARCH_IN_CONTAINER === '1' || existsSync('/.dockerenv');
}

/** Bytes available on /dev/shm, or null where the concept does not apply. */
export function shmBytes(): number | null {
  if (process.platform !== 'linux') return null;
  try {
    const stats = statfsSync('/dev/shm');
    return Number(stats.bsize) * Number(stats.blocks);
  } catch {
    return null;
  }
}

/**
 * Chrome's default /dev/shm demand. Docker gives a container 64 MB unless told
 * otherwise, and Chrome does not fail at launch — it renders happily and then
 * starts killing tabs once several pages are open, which at 16 lanes reads as
 * random mid-run crashes rather than a configuration problem.
 */
const SHM_FLOOR = 256 * 1024 * 1024;

/**
 * Launch flags a server needs and a laptop must not get.
 *
 * `--no-sandbox` disables a real security boundary, so it is applied ONLY in a
 * container, where the process is already isolated and user namespaces are
 * typically unavailable. It is never added on the operator's own machine, where
 * the sandbox works and the browser visits untrusted third-party sites.
 */
export function containerLaunchArgs(): string[] {
  if (!inContainer()) return [];
  const args = ['--no-sandbox', '--disable-setuid-sandbox'];
  const shm = shmBytes();
  // Preferred fix is `docker run --shm-size=1g`. This flag is the fallback for
  // when that was forgotten: it moves shared memory to /tmp, which is slower
  // but does not crash. Warning rather than silence, because the slow path
  // should be noticed and fixed.
  if (shm !== null && shm < SHM_FLOOR) {
    args.push('--disable-dev-shm-usage');
    console.error(`[display] /dev/shm is ${Math.round(shm / 1e6)} MB; falling back to --disable-dev-shm-usage. `
      + 'Run the container with --shm-size=1g instead — this path is slower.');
  }
  return args;
}

/**
 * The X display a headed Chrome should use, if one was provisioned.
 *
 * Set to ':99' on the server, where `aws/desktop.sh` runs Xvfb on that display
 * and exposes it through noVNC. Unset on a laptop, where the native window
 * server is used instead.
 */
export function virtualDisplay(): string | null {
  const display = process.env.RESEARCH_DISPLAY?.trim();
  return display ? display : null;
}

/**
 * Whether a visible browser can be shown, and if not, why.
 *
 * The reason is surfaced to the UI rather than kept internal: a Watch button
 * that silently does nothing is worse than one that says the server has no
 * display configured.
 */
export function headedIsPossible(): { ok: boolean; reason?: string } {
  if (process.platform !== 'linux') return { ok: true };
  if (virtualDisplay() || process.env.DISPLAY) return { ok: true };
  return {
    ok: false,
    reason: 'This host has no X display. Start Xvfb and set RESEARCH_DISPLAY (see aws/desktop.sh).',
  };
}

/**
 * The environment a headed child process needs.
 *
 * Returned as an overlay rather than mutating process.env, so a headless
 * backfill running in the same server process is never accidentally given a
 * DISPLAY it should not have.
 */
export function headedEnv(): Record<string, string> {
  const display = virtualDisplay();
  return display ? { DISPLAY: display } : {};
}
