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
  onOpen: (id: string) => void;
  onChoosePrescribed: (
    slug: string,
    minutes: number,
    prescription?: Prescription,
  ) => void;
  onOpenDemo: () => void;
  onBrowse: () => void;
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
  onOpen,
  onChoosePrescribed,
  onOpenDemo,
  onBrowse,
  onManageConnections,
  onBridgeAction,
  onViewProgress,
  onRetryDrain,
}: TodayViewProps) {
  return (
    <div className="page-content">
      <PageHeader
        title="Today"
        actions={
          <div className="date-chip">
            <span>
              {new Date(now).toLocaleDateString(undefined, {
                weekday: "long",
              })}
            </span>
            <strong>
              {new Date(now).toLocaleDateString(undefined, {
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
            onBrowse={onBrowse}
            onConnect={onManageConnections}
            onBridgeAction={onBridgeAction}
          />
          {!state?.sandboxMode && state?.ratings && (
            <TodayRatingCard
              ratings={state.ratings as RatingsProfileDto}
              onRetryDrain={onRetryDrain}
              onOpenAttempt={onOpen}
            />
          )}
        </div>
        <div className="today-side">
          <Panel className="panel progress-preview">
            <div className="section-heading">
              <h3>Progress</h3>
              <Button className="text-button" onClick={onViewProgress}>
                View progress <ArrowRight size={14} />
              </Button>
            </div>
            <div className="mini-stats">
              <div>
                {/* Until the app state arrives there is no count to show; a zero would read as a real count. */}
                <strong>{state ? completedCount : "—"}</strong>
                <span>assessments finished</span>
              </div>
              <div>
                <strong>
                  {state
                    ? state.followups.filter(
                        (s: any) => s.hasResponse || s.hasReflectionResponse,
                      ).length
                    : "—"}
                </strong>
                <span>reflections answered</span>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
