import { ParserContent } from "@/app/components/parser-content";
import {
  configurationProblem,
  endpointUrl,
  isModelConfigured,
  modelName,
} from "@/lib/agent/model-client";
import { prisma } from "@/lib/prisma";

/**
 * Everything on this page is request-time state: which provider is configured
 * (read from the environment) and the ParsedEndpoint rows. Without this the page
 * prerenders at build time, so a deployed instance would show the build machine's
 * provider and a frozen endpoint list — and rotating a key or adding an endpoint
 * would appear to do nothing until the next deploy.
 */
export const dynamic = "force-dynamic";

/**
 * A malformed AI_PROVIDER or AI_EXTRA_HEADERS makes config resolution throw. That
 * is worth showing on the page, not worth blanking the whole dashboard for.
 */
function safely(read: () => string | null): string | null {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export default async function ParserPage() {
  const endpoints = await prisma.parsedEndpoint.findMany({
    orderBy: [{ fallbackFor: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      label: true,
      url: true,
      fallbackFor: true,
      recencyDays: true,
      enabled: true,
      lastRunAt: true,
      headers: true,
    },
  });

  return (
    <ParserContent
      configured={isModelConfigured()}
      model={modelName()}
      // The HOST actually being called, not the adapter name. The adapter is a
      // protocol label ("anthropic" is the Messages wire format, which Tinker
      // serves Inkling Small over), and showing it read as a claim about which
      // vendor runs the model. The hostname cannot be misread that way.
      endpointHost={safely(() => new URL(endpointUrl()).host)}
      configProblem={safely(configurationProblem)}
      endpoints={endpoints.map((e) => ({
        id: e.id,
        label: e.label,
        url: e.url,
        fallbackFor: e.fallbackFor,
        recencyDays: e.recencyDays,
        enabled: e.enabled,
        lastRunAt: e.lastRunAt?.toISOString() ?? null,
        tier: e.fallbackFor ? 2 : 3,
        // Never send the header values to the browser — they can hold an API key.
        hasHeaders: Boolean(e.headers),
      }))}
    />
  );
}
