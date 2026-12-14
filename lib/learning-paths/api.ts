/** Shared plumbing for the faculty API routes: the session check, JSON bodies and error mapping. */
import { requireFaculty, type Session } from "./auth";
import { VersionError } from "./versions";

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

type Ctx = { params: Promise<Record<string, string>> };

/** Wrap a handler so it runs only for a signed-in faculty session (and, for writes, a same-site request). */
export function faculty(handler: (req: Request, s: Session, params: Record<string, string>) => Promise<Response>) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    const s = requireFaculty(req);
    if (s instanceof Response) return s;
    try {
      return await handler(req, s, (await ctx?.params) ?? {});
    } catch (e) {
      if (e instanceof VersionError) return json(e.status, { error: e.message, detail: e.detail ?? null });
      console.error("learning paths faculty api failed", e);
      return json(500, { error: "The server could not complete this request." });
    }
  };
}

export async function body<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new VersionError(400, "Send a JSON body.");
  }
}
