import { faculty, json } from "@/lib/learning-paths/api";
import { startJob } from "@/lib/learning-paths/jobs";
import { llmConfigured } from "@/lib/learning-paths/llm";
import { createUpload, listUploads, readUpload, uploadView } from "@/lib/learning-paths/uploads";
import { VersionError } from "@/lib/learning-paths/versions";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

export const GET = faculty(async () => json(200, { uploads: await listUploads() }));

/** Upload a course structure (multipart field "file": PDF, Word, text or Markdown, up to 10 MB); reading it starts at once. */
export const POST = faculty(async (req, s) => {
  if (!llmConfigured()) throw new VersionError(503, "Reading course structures needs the language model (LP_ASSISTANT_BASE_URL, LP_ASSISTANT_API_KEY), which is not configured on this server.");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new VersionError(400, "Send the file as multipart form data.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw new VersionError(400, "Choose a file to upload.");
  const u = await createUpload(file, s.name);
  const job = await startJob("read-course", { upload: u.id, filename: u.filename }, s.name, (p) => readUpload(u.id, p));
  return json(202, { upload: await uploadView(u.id), job: { id: job } });
});
