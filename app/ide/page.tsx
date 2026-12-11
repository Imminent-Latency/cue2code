import type { Metadata } from "next";
import StandaloneIde from "@/components/standalone-ide";

export const metadata: Metadata = {
  title: "Cue2Code browser IDE",
  description:
    "Zero-companion multi-language browser WASM IDE (Java 25, C++23, Python 3.14, JS ES2024, TS 7, Rust).",
  manifest: "/manifest.webmanifest",
};

export default function IdePage() {
  return <StandaloneIde />;
}
