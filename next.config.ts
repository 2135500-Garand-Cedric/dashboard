import type { NextConfig } from "next";

const manualAssistant = process.env.NODE_ENV === "development" && process.env.ASSISTANT_MANUAL_LOCAL === "1";
const nextConfig: NextConfig = {
  ...(manualAssistant && {
    distDir: "dev/assistant-next",
    typescript: { tsconfigPath: "dev/assistant-tsconfig.json" },
  }),
  // Search query strings can contain private finance descriptions or work/contact details.
  logging: {
    incomingRequests: {
      ignore: [
        /^\/(?:api\/)?(?:finance|projects|my-work)(?:[/?]|$)/,
        /^\/(?:api\/)?todos(?:[/?]|$)/,
        /^\/(?:api\/)?assistant(?:[/?]|$)/,
        /^\/(?:api\/)?notepad(?:[/?]|$)/,
        /^\/api\/work-(?:items|contacts|contexts)(?:[/?]|$)/,
      ],
    },
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          { key: "Service-Worker-Allowed", value: "/" },
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
      },
    ];
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
