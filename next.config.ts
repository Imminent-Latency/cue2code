import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: [
    "@cue2code/vfs",
    "@cue2code/runtimes",
    "@cue2code/intellisense",
    "@cue2code/languages",
    "@cue2code/code-editor",
    "@cue2code/workbench",
    "@cue2code/agents",
    "@cue2code/ide",
  ],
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
