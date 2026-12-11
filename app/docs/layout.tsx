import type { Metadata } from "next";
import DocsShell from "@/components/docs/docs-shell";

export const metadata: Metadata = {
  title: "Docs · Cue2Code",
  description:
    "Platform usage guides, BYOK model customization, evaluation methodology, and benchmark leaderboards for Cue2Code.",
};

export default function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DocsShell>{children}</DocsShell>;
}
