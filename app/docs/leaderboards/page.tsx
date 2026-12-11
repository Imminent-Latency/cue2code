import type { Metadata } from "next";
import ModelLeaderboardsClient from "@/components/docs/model-leaderboards-client";
import { getPublishedEvalSnapshot } from "@/lib/eval-benchmarks";

export const metadata: Metadata = {
  title: "Model Leaderboards · Cue2Code Docs",
  description:
    "Interactive 8-mode benchmark explorer and BYOK model recommendations across Cue2Code agent roles.",
};

export default function DocsLeaderboardsPage() {
  const snapshot = getPublishedEvalSnapshot();
  return <ModelLeaderboardsClient snapshot={snapshot} />;
}
