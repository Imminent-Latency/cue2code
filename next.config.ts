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
    "@cue2code/page-tools",
    "@cue2code/ide",
    "@cue2code/rustc-wasm",
    "@cue2code/java-lsp-wasm",
  ],
  serverExternalPackages: ["node:sqlite", "@pydantic/monty"],
  devIndicators: false,
  outputFileTracingExcludes: {
    "/**/*": ["./spikes/**", "./public/runtimes/**", "./toolchains/*/build/**", "./toolchains/*/*/build/**"],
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
