import { headedIsPossible, virtualDisplay, inContainer } from '../src/browser/display';

/**
 * What the UI's Run page says about the machine doing the work.
 *
 * The operator needs to know whether a run is happening on their laptop or on
 * a rented instance that is costing money, and — when it is the instance —
 * where to go to watch Chrome. Guessing from the URL is not enough: the UI is
 * reached through nginx, so the browser's address bar says nothing about the
 * host behind it.
 */
export type Machine = {
  where: 'local' | 'ec2';
  instanceId?: string;
  instanceType?: string;
  region?: string;
  /** 'spot' or 'on-demand' — spot can be reclaimed mid-run. */
  lifecycle?: string;
  publicHostname?: string;
  /** Where to watch Chrome, or null when no display is configured. */
  watchUrl: string | null;
  watchReason?: string;
  /** This instance in the EC2 console — for stopping it, or reading its metrics. */
  consoleUrl?: string;
  inContainer: boolean;
  /** Seconds this process has been up. Not instance uptime; this is what matters for a run. */
  uptimeSeconds: number;
};

const IMDS = 'http://169.254.169.254';

/**
 * Instance metadata is only reachable from an EC2 instance. On a laptop the
 * address is unroutable and the request hangs until the OS gives up, so every
 * call is given a hard deadline — without it the Run page would stall for
 * seconds on every poll during local development.
 */
async function imds(path: string, token: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${IMDS}${path}`, {
      headers: { 'x-aws-ec2-metadata-token': token },
      signal: AbortSignal.timeout(400),
    });
    return response.ok ? (await response.text()).trim() : undefined;
  } catch { return undefined; }
}

async function imdsToken(): Promise<string | null> {
  try {
    const response = await fetch(`${IMDS}/latest/api/token`, {
      method: 'PUT',
      // IMDSv2 only. v1 is a plain unauthenticated GET, which is what makes SSRF
      // against a metadata service dangerous; v2's token requirement is the
      // reason not to fall back to it when this fails.
      headers: { 'x-aws-ec2-metadata-token-ttl-seconds': '21600' },
      signal: AbortSignal.timeout(400),
    });
    return response.ok ? (await response.text()).trim() : null;
  } catch { return null; }
}

/**
 * Cached because none of it changes for the life of the process, and the Run
 * page polls every few seconds. A failed probe is cached too: a laptop should
 * not retry an unroutable address forever.
 */
let cached: Omit<Machine, 'uptimeSeconds' | 'watchUrl' | 'watchReason'> | null = null;

async function probe() {
  if (cached) return cached;
  const token = await imdsToken();
  if (!token) {
    cached = { where: 'local', inContainer: inContainer() };
    return cached;
  }
  const [instanceId, instanceType, region, lifecycle, publicHostname] = await Promise.all([
    imds('/latest/meta-data/instance-id', token),
    imds('/latest/meta-data/instance-type', token),
    imds('/latest/meta-data/placement/region', token),
    imds('/latest/meta-data/instance-life-cycle', token),
    imds('/latest/meta-data/public-hostname', token),
  ]);
  cached = {
    where: instanceId ? 'ec2' : 'local',
    instanceId, instanceType, region, lifecycle, publicHostname,
    inContainer: inContainer(),
  };
  return cached;
}

export async function machine(watchToken: string): Promise<Machine> {
  const base = await probe();
  const headed = headedIsPossible();

  // The watch URL is served by the SAME origin as the UI, behind the same
  // basic auth, so it is deliberately a relative path rather than a
  // host:port built from metadata. Pointing it at the instance's public
  // hostname on port 6080 would expose noVNC directly, bypassing the auth
  // that is the only thing protecting this data.
  //
  // The token is NOT belt-and-braces; the WebSocket cannot be authenticated
  // any other way. A browser will not attach basic-auth credentials to a
  // WebSocket handshake and the JS API cannot set headers, so the upgrade
  // arrives anonymous and the page reports "Failed to connect to server" while
  // every HTTP request beside it succeeds. noVNC's `path` parameter is what
  // carries it, and the token only ever reaches a caller who already
  // authenticated to reach this endpoint.
  const wsPath = encodeURIComponent(`watch/websockify?token=${watchToken}`);
  const watchUrl = virtualDisplay()
    ? `/watch/vnc.html?autoconnect=1&resize=scale&path=${wsPath}`
    : null;

  // A direct link to the machine in the AWS console. The operator needs a way
  // to reach the instance that does not depend on this server still answering:
  // if the container has wedged, the UI is exactly what cannot be trusted to
  // tell you about it, and this link still works.
  const consoleUrl = base.instanceId
    ? `https://${base.region}.console.aws.amazon.com/ec2/home?region=${base.region}#InstanceDetails:instanceId=${base.instanceId}`
    : undefined;

  return {
    ...base,
    consoleUrl,
    watchUrl,
    watchReason: watchUrl ? undefined : (headed.reason ?? 'No virtual display configured on this host.'),
    uptimeSeconds: Math.round(process.uptime()),
  };
}
