import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  agentRules: false,
  experimental: { agentUpgrade: false },
  poweredByHeader: false,
  // These load WebAssembly, native sockets or child processes, so leave them out of the bundle.
  serverExternalPackages: ["pg", "ioredis", "undici", "quickjs-emscripten", "@langchain/langgraph", "@langchain/core", "@langchain/langgraph-checkpoint-postgres", "@modelcontextprotocol/sdk"],
  turbopack: { root: import.meta.dirname },
  headers: async () => [{
    source: "/:path*",
    headers: [
      { key: "x-content-type-options", value: "nosniff" },
      { key: "x-frame-options", value: "DENY" },
      { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
    ],
  }],
};
export default config;
