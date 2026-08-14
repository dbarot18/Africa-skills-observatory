import { SourcesContent } from "@/app/components/sources-content";
import {
  configurationProblem,
  endpointUrl,
  isModelConfigured,
  modelName,
  providerName,
} from "@/lib/agent/model-client";

/**
 * The AI Job Parser entry reports which model is ACTUALLY configured, which is
 * request-time state read from the environment. Prerendered, this page would show
 * the build machine's provider forever — the same trap /parser fell into — and a
 * provenance page that lies about which vendor is called is worse than one that
 * says nothing.
 */
export const dynamic = "force-dynamic";

/** A malformed AI_PROVIDER or AI_EXTRA_HEADERS makes config resolution throw. */
function safely(read: () => string | null): string | null {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export default function SourcesPage() {
  return (
    <SourcesContent
      modelInfo={{
        configured: isModelConfigured(),
        model: modelName(),
        // The adapter name is a WIRE FORMAT, not a vendor — "anthropic" is the
        // Messages API shape, which is what Tinker serves Inkling Small over. The
        // host is what actually answers, so both are shown and labelled.
        wireFormat: safely(providerName),
        host: safely(() => new URL(endpointUrl()).host),
        problem: safely(configurationProblem),
      }}
    />
  );
}
