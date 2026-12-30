"use client";
import { useEffect, useState } from "react";
import { Button, PageHeader, Panel, SectionSwitch } from "./ui";
import { ArrowRight } from "lucide-react";
import ProblemPrescription, {
  type useProblemPrescription,
} from "./problem-prescription";
import { TodayRatingCard, type RatingsProfileDto } from "./skill-profile";
import TodayChatView from "./today-chat-view";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type { LanguageId } from "@/lib/languages";
import type { Prescription } from "@/lib/prescription-types";
import { countAnsweredReflectionChains } from "@/lib/revisit-chain";
import {
  readStoredTodayMode,
  writeStoredTodayMode,
  type TodayViewMode,
} from "@/lib/today-chat-types";

// Today. Pure view coordinator: all workspace state and API calls stay in Workspace or /api/today-chat.
export type TodayViewProps = {
  now: number;
  state: any;
  language: LanguageId;
  profileId?: string;
  initialMode?: TodayViewMode;
  mode?: TodayViewMode;
  onModeChange?: (mode: TodayViewMode) => void;
  initialMessages?: import("@/lib/today-chat-types").TodayChatMessage[];
  prescription: ReturnType<typeof useProblemPrescription>;
  connection: BridgeConnection;
  agentStatus: any;
  busy: boolean;
  completedCount: number;
  answeredReflectionsCount?: number;
  loadError?: React.ReactNode;
  initialSandboxMode?: boolean;
  onOpen: (id: string) => void;
  onChoosePrescribed: (
    slug: string,
    minutes: number,
    prescription?: Prescription,
  ) => void;
  onOpenDemo: () => void;
  onManageConnections: () => void;
  onBridgeAction: () => void;
  onViewProgress: () => void;
  onOpenPuzzles?: () => void;
  onRetryDrain: () => Promise<void>;
  onReload?: () => Promise<void> | void;
};

export default function TodayView({
  now,
  state,
  language,
  profileId = "default",
  initialMode = "cue",
  mode: controlledMode,
  onModeChange,
  initialMessages,
  prescription,
  connection,
  agentStatus,
  busy,
  completedCount,
  answeredReflectionsCount,
  loadError,
  initialSandboxMode,
  onOpen,
  onChoosePrescribed,
  onOpenDemo,
  onManageConnections,
  onBridgeAction,
  onViewProgress,
  onOpenPuzzles,
  onRetryDrain,
  onReload,
}: TodayViewProps) {
  const [uncontrolledMode, setUncontrolledMode] = useState<TodayViewMode>(initialMode);
  const mode = controlledMode ?? uncontrolledMode;

  useEffect(() => {
    if (controlledMode !== undefined) return;
    setUncontrolledMode(readStoredTodayMode(initialMode));
  }, [controlledMode, initialMode]);

  const changeMode = (next: TodayViewMode) => {
    if (controlledMode === undefined) {
      setUncontrolledMode(next);
      writeStoredTodayMode(next);
    }
    onModeChange?.(next);
  };

  const loading = !state && !loadError;
  const pendingCount = loading ? <span className="loading-shape" aria-hidden="true" /> : "—";

  return (
    <div className={`page-content${mode === "cue" ? " today-chat-page" : ""}`}>
      <PageHeader
        title="Cue"
        actions={
          <div className="today-header-actions">
            <SectionSwitch
              aria-label="Cue view mode"
              value={mode}
              onChange={changeMode}
              data={[
                { value: "cue", label: "Chat" },
                { value: "classic", label: "Classic" },
              ]}
            />
            {/* The server's language and time zone can differ from the browser's, so
                the date waits for the state, which only loads in the browser. */}
            <div className="date-chip">
              <span>
                {loading
                  ? "\u00a0"
                  : new Date(now).toLocaleDateString(undefined, {
                      weekday: "long",
                    })}
              </span>
              <strong>
                {loading
                  ? "\u00a0"
                  : new Date(now).toLocaleDateString(undefined, {
                      month: "long",
                      day: "numeric",
                    })}
              </strong>
            </div>
          </div>
        }
      />
      {mode === "cue" ? (
        <TodayChatView
          now={now}
          state={state}
          language={language}
          profileId={profileId}
          initialMessages={initialMessages}
          prescription={prescription}
          connection={connection}
          agentStatus={agentStatus}
          busy={busy}
          completedCount={completedCount}
          answeredReflectionsCount={answeredReflectionsCount}
          loadError={loadError}
          onOpen={onOpen}
          onChoosePrescribed={onChoosePrescribed}
          onOpenDemo={onOpenDemo}
          onManageConnections={onManageConnections}
          onBridgeAction={onBridgeAction}
          onViewProgress={onViewProgress}
          onOpenPuzzles={onOpenPuzzles}
          onRetryDrain={onRetryDrain}
          onReload={onReload}
        />
      ) : (
        /* Two independent columns so the side cards keep their own height when
            the hero grows (evidence, coach drawer). Below 1100px they stack. */
        <div className="today-grid">
          <div className="today-main">
            <div data-tour="today-challenge">
              <ProblemPrescription
                controller={prescription}
                language={language}
                isPremium={Boolean(connection?.isPremium)}
                continuation={state?.recommendation}
                gate={state?.ratings?.gate}
                ready={
                  !!connection?.isSignedIn &&
                  !!agentStatus?.signedIn &&
                  !state?.sandboxMode
                }
                bridgeConnection={connection}
                agentSignedIn={!!agentStatus?.signedIn}
                disabled={busy}
                onOpen={onOpen}
                onChoose={onChoosePrescribed}
                onOpenDemo={onOpenDemo}
                onConnect={onManageConnections}
                onBridgeAction={onBridgeAction}
              />
            </div>
            {loading && !initialSandboxMode && (
              <Panel className="panel rating-summary-card" aria-label="Loading skill ratings" aria-busy="true">
                <div className="section-heading"><h3>Skill rating</h3></div>
                <div className="rating-placeholder" aria-hidden="true">
                  <span className="loading-shape" />
                  <span className="loading-shape" />
                </div>
              </Panel>
            )}
            {!state?.sandboxMode && state?.ratings && (
              <TodayRatingCard
                ratings={state.ratings as RatingsProfileDto}
                onRetryDrain={onRetryDrain}
                onOpenAttempt={onOpen}
              />
            )}
          </div>
          <div className="today-side">
            <Panel className="panel progress-preview" aria-busy={loading}>
              <div className="section-heading">
                <h3>Progress</h3>
                <Button className="text-button" onClick={onViewProgress}>
                  View progress <ArrowRight size={14} />
                </Button>
              </div>
              <div className="mini-stats">
                <div>
                  {/* Until the app state arrives there is no count to show; a zero would read as a real count. */}
                  <strong>{state ? completedCount : pendingCount}</strong>
                  <span>assessments finished</span>
                </div>
                <div>
                  <strong>
                    {state
                      ? (answeredReflectionsCount ??
                        countAnsweredReflectionChains(
                          state.followups ?? [],
                          state.attempts ?? [],
                        ))
                      : pendingCount}
                  </strong>
                  <span>reflections answered</span>
                </div>
              </div>
            </Panel>
            {loadError}
          </div>
        </div>
      )}
    </div>
  );
}
