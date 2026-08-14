/**
 * Accept a free-form object argument whether it arrived as an object or as a
 * JSON-encoded string.
 *
 * Gemini's Schema type cannot express an object with no declared properties, so
 * `lib/agent/model/providers/google.ts` rewrites those arguments as strings
 * (`http_request.headers`, `submit_jobs.field_mapping`). Smaller models on other
 * providers do the same thing unprompted — stringifying a nested object is one of
 * the most common tool-call mistakes there is.
 *
 * Rather than making each tool defend itself, both shapes are normalised here, so
 * the tool layer sees an object regardless of which provider produced it.
 */

export function coerceJsonObject(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return {};

  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Not JSON — there is nothing to recover, and an empty object lets the tool
      // report a legible error instead of throwing on a property access.
      return {};
    }
  }

  return {};
}
