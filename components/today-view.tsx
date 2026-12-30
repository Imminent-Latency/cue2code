"use client";
import { Button, PageHeader, Panel } from "./ui";
import { ArrowRight } from "lucide-react";
import ProblemPrescription, {
  type useProblemPrescription,
} from "./problem-prescription";
import { TodayRatingCard, type RatingsProfileDto } from "./skill-profile";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type { LanguageId } from "@/lib/languages";
import type { Prescription } from "@/lib/prescription-types";
import { countAnsweredReflectionChains } from "@/lib/revisit-chain";

// Today. Pure view: all state, effects and API calls stay in Workspace.
export type TodayViewProps = {
  now: number;
  state: any;
  language: LanguageId;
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
  onRetryDrain: () => Promise<void>;
};

export default function TodayView({
  now,
  state,
  language,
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
  onRetryDrain,
}: TodayViewProps) {
  const loading = !state && !loadError;
  const pendingCount = loading ? <span className="loading-shape" aria-hidden="true" /> : "—";
  return (
    <div className="page-content">
      <PageHeader
        title="Today"
        actions={
          // The server's language and time zone can differ from the browser's, so
          // the date waits for the state, which only loads in the browser.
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
        }
      />
      {/* Two independent columns so the side cards keep their own height when
          the hero grows (evidence, coach drawer). Below 1100px they stack. */}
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
    </div>
  );
}
