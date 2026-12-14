"use client";

import AocView from "./aoc-view";
import SystemsCheckView from "./systemscheck-view";
import { PageHeader, PageTabPanel, PageTabs } from "./ui";
import type { AocConnection } from "@/lib/aoc-bridge";
import type { SystemsCheckConnection } from "@/lib/systemscheck-bridge";
import type { LanguageId } from "@/lib/languages";
import type { PuzzleCollectionId } from "@/lib/routes";

export const PUZZLE_COLLECTION_LABELS: Record<PuzzleCollectionId, string> = {
  aoc: "Advent of Code",
  systemscheck: "Systems Check",
};

const COLLECTION_ORDER: PuzzleCollectionId[] = ["aoc", "systemscheck"];

export type PuzzlesViewProps = {
  collection: PuzzleCollectionId;
  activeAocDay?: number;
  activeSystemsCheckMission?: number;
  aocConnection: AocConnection;
  systemsCheckConnection: SystemsCheckConnection;
  onCollectionChange: (collection: PuzzleCollectionId) => void;
  onAocBridgeAction: () => void;
  onRecheckAocBridge: () => void;
  onSystemsCheckBridgeAction: () => void;
  onRecheckSystemsCheckBridge: () => void;
  onOpenExtensionSetup: () => void;
  onActiveAocDayChange: (day: number | null) => void;
  onActiveSystemsCheckMissionChange: (mission: number | null) => void;
  onLanguageChange?: (language: LanguageId) => void;
};

export default function PuzzlesView({
  collection,
  activeAocDay,
  activeSystemsCheckMission,
  aocConnection,
  systemsCheckConnection,
  onCollectionChange,
  onAocBridgeAction,
  onRecheckAocBridge,
  onSystemsCheckBridgeAction,
  onRecheckSystemsCheckBridge,
  onOpenExtensionSetup,
  onActiveAocDayChange,
  onActiveSystemsCheckMissionChange,
  onLanguageChange,
}: PuzzlesViewProps) {
  // When a puzzle workbench is open, skip the hub header + collection tabs so
  // the workbench owns the full session viewport cleanly.
  if (collection === "aoc" && activeAocDay !== undefined) {
    return (
      <AocView
        embedded
        connection={aocConnection}
        activeDayNumber={activeAocDay}
        onBridgeAction={onAocBridgeAction}
        onRecheckBridge={onRecheckAocBridge}
        onOpenExtensionSetup={onOpenExtensionSetup}
        onActiveDayChange={onActiveAocDayChange}
        onLanguageChange={onLanguageChange}
      />
    );
  }
  if (
    collection === "systemscheck" &&
    activeSystemsCheckMission !== undefined
  ) {
    return (
      <SystemsCheckView
        embedded
        connection={systemsCheckConnection}
        activeMissionNumber={activeSystemsCheckMission}
        onBridgeAction={onSystemsCheckBridgeAction}
        onRecheckBridge={onRecheckSystemsCheckBridge}
        onOpenExtensionSetup={onOpenExtensionSetup}
        onActiveMissionChange={onActiveSystemsCheckMissionChange}
        onLanguageChange={onLanguageChange}
      />
    );
  }

  return (
    <div className="page-content puzzles-page">
      <PageHeader
        title="Collected puzzles"
        description="Untimed engineering and coding puzzle collections solved in your workspace."
      />
      <PageTabs
        aria-label="Puzzle collections"
        value={collection}
        onChange={onCollectionChange}
        tabs={COLLECTION_ORDER.map((id) => ({
          value: id,
          label: PUZZLE_COLLECTION_LABELS[id],
        }))}
      >
        <PageTabPanel value="aoc">
          <AocView
            embedded
            connection={aocConnection}
            activeDayNumber={activeAocDay}
            onBridgeAction={onAocBridgeAction}
            onRecheckBridge={onRecheckAocBridge}
            onOpenExtensionSetup={onOpenExtensionSetup}
            onActiveDayChange={onActiveAocDayChange}
            onLanguageChange={onLanguageChange}
          />
        </PageTabPanel>
        <PageTabPanel value="systemscheck">
          <SystemsCheckView
            embedded
            connection={systemsCheckConnection}
            activeMissionNumber={activeSystemsCheckMission}
            onBridgeAction={onSystemsCheckBridgeAction}
            onRecheckBridge={onRecheckSystemsCheckBridge}
            onOpenExtensionSetup={onOpenExtensionSetup}
            onActiveMissionChange={onActiveSystemsCheckMissionChange}
            onLanguageChange={onLanguageChange}
          />
        </PageTabPanel>
      </PageTabs>
    </div>
  );
}
