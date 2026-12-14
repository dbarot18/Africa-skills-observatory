import { facultyConfigured, sessionOf } from "@/lib/learning-paths/auth";
import { facultyPage, loginPage } from "@/lib/learning-paths/faculty-page";

export const dynamic = "force-dynamic";

const html = (status: number, body: string) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "same-origin" } });

/** Faculty mode: the student page with the faculty layer, for a signed-in faculty session only. */
export async function GET(req: Request) {
  if (!facultyConfigured()) return html(503, loginPage("Faculty mode is not configured on this server."));
  if (!sessionOf(req)) return Response.redirect(new URL("/learning-paths/faculty/login", req.url), 303);
  try {
    return html(200, await facultyPage());
  } catch (error) {
    console.error("faculty page failed", error);
    return html(500, loginPage("The faculty page could not be built. Regenerate it with onet/scripts/learning_paths_page.py."));
  }
}
