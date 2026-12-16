"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Code2,
  LoaderCircle,
  Lock,
  RefreshCw,
  RotateCcw,
  Terminal,
} from "lucide-react";
import { Button, EmptyState, PageHeader, Panel } from "./ui";
import { useManagedToast } from "./overlay-toast";
import SystemsCheckWorkbench from "./systemscheck-workbench";
import { api, bridge } from "@/lib/browser";
import { hydrateSystemsCheckMissionFromCache } from "@/lib/client-problem-cache";
import {
  canOpenSystemsCheck,
  type SystemsCheckConnection,
} from "@/lib/systemscheck-bridge";
import {
  defaultSystemsCheckManifest,
  SYSTEMSCHECK_ORIGIN,
  type SystemsCheckManifest,
  type SystemsCheckMissionRecord,
  type SystemsCheckMissionSummary,
  type SystemsCheckProjectSnapshot,
} from "@/lib/systemscheck-types";
import type { AocToolchainStatus } from "@/lib/aoc-types";
import { languageConfig, type LanguageId } from "@/lib/languages";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type SystemsCheckViewProps = {
  connection: SystemsCheckConnection;
  activeMissionNumber?: number;
  embedded?: boolean;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onOpenExtensionSetup: () => void;
  onActiveMissionChange: (mission: number | null) => void;
  onLanguageChange?: (language: LanguageId) => void;
};

export default function SystemsCheckView(props: SystemsCheckViewProps) {
  const { connection, embedded = false, onOpenExtensionSetup, onRecheckBridge } =
    props;
  if (canOpenSystemsCheck(connection)) {
    return <SystemsCheckMissionsView {...props} />;
  }
  const checking = connection.kind === "checking";
  const missing = connection.kind === "extension-missing";
  const gatePanel = (
    <Panel className="panel">
      <EmptyState
        icon={
          checking ? (
            <LoaderCircle className="spin" size={20} />
          ) : (
            <Terminal size={20} />
          )
        }
        action={
          checking ? undefined : (
            <div className="connection-actions">
              <Button className="button primary" onClick={onOpenExtensionSetup}>
                Open extension setup <ArrowRight size={14} />
              </Button>
              <Button className="button secondary" onClick={onRecheckBridge}>
                Check again <RotateCcw size={14} />
              </Button>
            </div>
          )
        }
      >
        <span>
          {checking
            ? "Checking for Cue2Code Bridge…"
            : missing
              ? "Install Cue2Code Bridge to browse Systems Check missions. Sign in is only needed for personal inputs and answer submissions."
              : connection.detail}
        </span>
      </EmptyState>
    </Panel>
  );

  if (embedded) return gatePanel;
  return (
    <div className="page-content aoc-page">
      <PageHeader
        title="Systems Check"
        description="An engineering puzzle game set aboard the fictional starship Orion, by Ian Carey."
      />
      {gatePanel}
    </div>
  );
}

function SystemsCheckMissionsView({
  connection,
  activeMissionNumber,
  embedded = false,
  onBridgeAction,
  onActiveMissionChange,
  onLanguageChange,
}: SystemsCheckViewProps) {
  const [manifest, setManifest] = useState<SystemsCheckManifest>(() =>
    defaultSystemsCheckManifest(),
  );
  const [summaries, setSummaries] = useState<SystemsCheckMissionSummary[]>([]);
  const [toolchain, setToolchain] = useState<AocToolchainStatus>();
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [openingMission, setOpeningMission] = useState<number | null>(null);
  const [activeMission, setActiveMission] = useState<{
    record: SystemsCheckMissionRecord;
    filesystemProjects: boolean;
    starters: Record<LanguageId, string>;
    projects: Record<LanguageId, SystemsCheckProjectSnapshot>;
  } | null>(null);
  const activeMissionRef = useRef<number | null>(null);
  activeMissionRef.current = activeMission?.record.mission ?? null;
  const openingMissionRef = useRef<number | null>(null);
  openingMissionRef.current = openingMission;
  const [error, setError] = useState("");

  const loadLocal = useCallback(async () => {
    try {
      const data = await api("/api/systemscheck");
      setManifest(data.manifest ?? defaultSystemsCheckManifest());
      setSummaries(data.missions ?? []);
      setToolchain(data.toolchain);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLocal();
  }, [loadLocal]);

  const syncManifest = useCallback(async () => {
    setSyncing(true);
    setError("");
    try {
      const live = await bridge("scMissions");
      const saved = await api("/api/systemscheck", {
        action: "save-manifest",
        manifest: live,
      });
      setManifest(saved.manifest);
      setSummaries(saved.missions ?? []);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSyncing(false);
    }
  }, []);

  const lastAutoSync = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (loading || activeMission) return;
    const stale =
      !manifest.fetchedAt ||
      Date.now() - manifest.fetchedAt > 60_000 ||
      manifest.missions.length === 0;
    const authMismatch = connection.isSignedIn !== manifest.isSignedIn;
    if (
      (stale || authMismatch) &&
      lastAutoSync.current !== connection.isSignedIn
    ) {
      lastAutoSync.current = connection.isSignedIn;
      void syncManifest();
    }
  }, [
    loading,
    activeMission,
    connection.isSignedIn,
    manifest.fetchedAt,
    manifest.isSignedIn,
    manifest.missions.length,
    syncManifest,
  ]);

  const openMission = useCallback(
    async (missionNum: number, notifyRoute = true) => {
      if (openingMissionRef.current === missionNum) return;
      openingMissionRef.current = missionNum;
      setOpeningMission(missionNum);
      setError("");
      try {
        const data = await api(`/api/systemscheck/mission/${missionNum}`);
        const hydratedMission = await hydrateSystemsCheckMissionFromCache(
          data.mission,
        );
        setActiveMission({
          record: hydratedMission,
          filesystemProjects: data.filesystemProjects,
          starters: data.starters,
          projects: data.projects,
        });
        if (notifyRoute) {
          onActiveMissionChange(missionNum);
        }
      } catch (e) {
        setError(errorText(e));
        if (!notifyRoute) {
          onActiveMissionChange(null);
        }
      } finally {
        if (openingMissionRef.current === missionNum) {
          openingMissionRef.current = null;
        }
        setOpeningMission(null);
      }
    },
    [onActiveMissionChange],
  );

  useEffect(() => {
    if (activeMissionNumber === undefined) {
      if (activeMissionRef.current !== null) {
        setActiveMission(null);
        void loadLocal();
      }
      return;
    }
    if (
      activeMissionRef.current !== activeMissionNumber &&
      openingMissionRef.current !== activeMissionNumber
    ) {
      void openMission(activeMissionNumber, false);
    }
  }, [activeMissionNumber, openMission, loadLocal]);

  const handleRefreshToolchain = useCallback(async () => {
    try {
      const res = await api("/api/systemscheck/run", { action: "toolchain" });
      setToolchain(res.toolchain);
    } catch {
      /* Ignore probe failures. */
    }
  }, []);

  useManagedToast(
    "sc-view-error",
    !activeMission && error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss Systems Check error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );

  if (!activeMission && activeMissionNumber !== undefined) {
    return (
      <div className="aoc-day-loading">
        <EmptyState icon={<LoaderCircle className="spin" size={20} />}>
          Opening Mission {activeMissionNumber}…
        </EmptyState>
      </div>
    );
  }

  if (activeMission) {
    return (
      <SystemsCheckWorkbench
        initialMission={activeMission.record}
        starters={activeMission.starters}
        initialProjects={activeMission.projects}
        filesystemProjects={activeMission.filesystemProjects}
        connection={connection}
        toolchain={toolchain}
        onBack={() => {
          setActiveMission(null);
          onActiveMissionChange(null);
          void loadLocal();
        }}
        onSyncBridgeAction={onBridgeAction}
        onRefreshToolchain={handleRefreshToolchain}
        onLanguageChange={onLanguageChange}
        onMissionUpdated={(updated) => {
          setActiveMission((prev) =>
            prev ? { ...prev, record: updated } : prev,
          );
          setSummaries((prev) => {
            const exists = prev.some((s) => s.mission === updated.mission);
            const nextSummary: SystemsCheckMissionSummary = {
              mission: updated.mission,
              title: updated.title,
              solvedParts: updated.parts.filter((p) => p.solved).length,
              totalParts: Math.max(1, updated.parts.length),
              hasInput: Boolean(updated.puzzleInput || updated.hasPuzzleInput),
              hasCode: true,
              runCount: updated.runs.length,
              submissionCount: updated.submissions.length,
              lastLanguage: updated.activeLanguage,
              updatedAt: updated.updatedAt,
            };
            return exists
              ? prev.map((s) => (s.mission === updated.mission ? nextSummary : s))
              : [...prev, nextSummary];
          });
        }}
      />
    );
  }

  const unlockedCount = manifest.missions.filter((m) => m.unlocked).length;
  const completedCount = manifest.missions.filter((m) => m.complete).length;

  const toolbarRow = (
    <div className="sc-manifest-bar">
      <div className="sc-manifest-meta">
        <span>
          An engineering puzzle game set aboard the fictional starship Orion, by Ian Carey.{" "}
          {connection.isSignedIn
            ? unlockedCount > 0
              ? `Cadet ${connection.username ?? "signed in"} · ${completedCount} of ${unlockedCount} missions complete.`
              : `Cadet ${connection.username ?? "signed in"} · Sync to load missions.`
            : "Sign in for personal inputs and answer submissions."}
        </span>{" "}
        <a
          className="aoc-site-link"
          href={`${SYSTEMSCHECK_ORIGIN}/missions`}
          target="_blank"
          rel="noopener noreferrer"
        >
          systemscheck.dev <ArrowUpRight size={14} />
        </a>
      </div>
      <div className="aoc-header-actions">
        {manifest.missions.length > 0 && (
          <Button
            className="button secondary"
            disabled={syncing}
            onClick={() => void syncManifest()}
          >
            <RefreshCw size={14} className={syncing ? "spin" : undefined} /> Sync
            missions
          </Button>
        )}
        {connection.kind !== "ready" && (
          <Button className="button primary" onClick={onBridgeAction}>
            {connection.actionLabel}
            {connection.externalUrl ? (
              <ArrowUpRight size={16} />
            ) : (
              <RotateCcw size={16} />
            )}
          </Button>
        )}
      </div>
    </div>
  );

  const grid = loading && manifest.missions.length === 0 ? (
    <EmptyState icon={<LoaderCircle className="spin" size={20} />}>
      Loading Systems Check missions…
    </EmptyState>
  ) : manifest.missions.length === 0 ? (
    <Panel className="panel">
      <EmptyState
        icon={<Terminal size={20} />}
        action={
          <Button
            className={
              connection.kind === "ready" ? "button primary" : "button secondary"
            }
            disabled={syncing}
            onClick={() => void syncManifest()}
          >
            <RefreshCw size={14} className={syncing ? "spin" : undefined} />{" "}
            Sync missions
          </Button>
        }
      >
        <span>
          Sync with systemscheck.dev to load available Starship Orion missions.
        </span>
      </EmptyState>
    </Panel>
  ) : (
    <div className="aoc-calendar-grid sc-mission-grid">
      {manifest.missions.map((m) => {
        const summary = summaries.find((s) => s.mission === m.id);
        const solvedLocally = summary && summary.solvedParts > 0;
        const complete = m.complete || Boolean(summary && summary.solvedParts >= summary.totalParts);
        const isLocked = !m.unlocked;
        const cardClass = [
          "aoc-day-card",
          "sc-mission-card",
          isLocked ? "locked" : "unlocked",
          complete ? "complete" : m.solved || solvedLocally ? "partial" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={m.id}
            type="button"
            className={cardClass}
            disabled={isLocked || openingMission !== null}
            onClick={() => void openMission(m.id)}
          >
            <div className="aoc-day-card-top">
              <span className="aoc-day-number">
                <Terminal size={14} /> Mission {m.id}
              </span>
              <span className="sc-mission-score">
                {isLocked ? (
                  <Lock size={14} className="aoc-star-empty" />
                ) : (
                  m.statusText || "Open"
                )}
              </span>
            </div>

            <strong className="aoc-day-title">
              {openingMission === m.id ? (
                <>
                  <LoaderCircle size={14} className="spin" /> Opening…
                </>
              ) : (
                m.title
              )}
            </strong>

            <div className="aoc-day-card-foot">
              {summary?.hasInput && (
                <span className="aoc-mini-pill">
                  <CheckCircle2 size={14} /> Input
                </span>
              )}
              {summary?.hasCode && summary.lastLanguage && (
                <span className="aoc-mini-pill">
                  <Code2 size={14} />{" "}
                  {languageConfig(summary.lastLanguage).label}
                </span>
              )}
              {isLocked ? (
                <span className="aoc-mini-pill muted">
                  {m.statusText && m.statusText.toLowerCase() !== "locked"
                    ? m.statusText
                    : "Locked"}
                </span>
              ) : (
                !summary?.hasCode && (
                  <span className="aoc-mini-pill muted">
                    {complete
                      ? "Complete"
                      : m.solved
                        ? "In progress"
                        : "Ready to solve"}
                  </span>
                )
              )}
            </div>
          </button>
        );
      })}
    </div>
  );

  if (embedded) {
    return (
      <div className="sc-embedded">
        {toolbarRow}
        {grid}
      </div>
    );
  }

  return (
    <div className="page-content aoc-page">
      <PageHeader
        title="Systems Check"
        description="An engineering puzzle game set aboard the fictional starship Orion, by Ian Carey."
      />
      {toolbarRow}
      {grid}
    </div>
  );
}
