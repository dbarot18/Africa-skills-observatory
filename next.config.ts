import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `@huggingface/transformers` pulls in onnxruntime-node, a native module that
  // unpacks to ~211 MB. Bundling it would blow a serverless function's size limit,
  // and it cannot be bundled anyway — the .node binary has to be loaded from disk.
  //
  // It is only reached when EMBED_PROVIDER resolves to "local". For a serverless
  // deploy, set EMBED_BASE_URL so the copilot embeds its one short question per
  // request over HTTP instead. See lib/vector/embed.ts.
  serverExternalPackages: ["pdfkit", "@prisma/client", "@huggingface/transformers"],
  // The TEC learning-paths page is a static file built by onet/scripts/learning_paths_page.py into
  // public/learning-paths/. Served from this origin it reads live counts from /api/learning-paths.
  async rewrites() {
    return [{ source: "/learning-paths", destination: "/learning-paths/index.html" }];
  },
  // Locally, learning paths and faculty mode run as their own server: this app on
  // port 3002 with LEARNING_PATHS_STANDALONE=1, so its root opens learning paths
  // instead of the dashboard. Unset (the dashboard, any deployment): no redirect.
  async redirects() {
    return process.env.LEARNING_PATHS_STANDALONE
      ? [{ source: "/", destination: "/learning-paths", permanent: false }]
      : [];
  },
};

export default nextConfig;
