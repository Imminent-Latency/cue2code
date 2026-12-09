import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["node:sqlite", "@pydantic/monty"],
  devIndicators: false,
  outputFileTracingExcludes: {
    "/**/*": ["./spikes/**", "./public/runtimes/**"],
  },
  async headers() {
    return [
      {
        source: "/runtimes/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
          {
            key: "Cross-Origin-Resource-Policy",
            value: "same-origin",
          },
        ],
      },
    ];
  },
};

export default config;
