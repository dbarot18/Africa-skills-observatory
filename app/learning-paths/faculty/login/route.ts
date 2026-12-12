import { sessionOf } from "@/lib/learning-paths/auth";
import { loginPage } from "@/lib/learning-paths/faculty-page";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (sessionOf(req)) return Response.redirect(new URL("/learning-paths/faculty", req.url), 303);
  return new Response(loginPage(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" } });
}
