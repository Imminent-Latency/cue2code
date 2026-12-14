"use client";
import { Button, EmptyState, Panel, TextInput } from "./ui";
import { useEffect, useState } from "react";
import { Select } from "@mantine/core";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  RotateCcw,
} from "lucide-react";
import { bridge } from "@/lib/browser";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import { demoProblem } from "@/lib/demo";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type ProblemCatalogProps = {
  onChoose: (slug: string) => void;
  disabled: boolean;
  connection: BridgeConnection;
  onBridgeAction: () => void;
  onRecheck: () => void;
  onOpenExtensionSetup: () => void;
};

export default function ProblemCatalog({
  onChoose,
  disabled,
  connection,
  onBridgeAction,
  onRecheck,
  onOpenExtensionSetup,
}: ProblemCatalogProps) {
  const [search, setSearch] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [skip, setSkip] = useState(0);
  const [data, setData] = useState<any>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!connection.bridgeReachable) {
      setLoading(false);
      setData(undefined);
      setError("");
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const d = await bridge("list", { search, difficulty, skip, limit: 20 });
        if (live) {
          setData(d);
          setError("");
        }
      } catch (e) {
        if (live) setError(errorText(e));
      } finally {
        if (live) setLoading(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [
    search,
    difficulty,
    skip,
    connection.bridgeReachable,
    connection.kind,
    connection.isSignedIn,
    retry,
  ]);
  const checking = connection.kind === "checking";
  const awaitingList = connection.bridgeReachable && !checking && !data && !error;
  const showConnectionActions = !connection.isSignedIn && !checking;
  // Not installed, or installed without access to LeetCode: both are fixed in
  // extension setup, not by checking again.
  const extensionMissing =
    connection.kind === "extension-missing" ||
    connection.kind === "permissions-missing";
  const connectionMessage =
    connection.kind === "signed-out"
      ? "LeetCode sign-in is optional. Sign in to run or submit solutions on LeetCode, or try the demo exercise."
      : `${connection.label}. ${connection.detail}`;
  // One set of connection actions, shown large in the empty state and compact
  // in the notice above a list that is already browsable.
  const connectionActions = (compact: boolean) => {
    const size = compact ? " compact" : "";
    return (
      <div className="connection-actions library-banner-actions">
        <Button
          className={`button primary${size}`}
          disabled={disabled}
          onClick={extensionMissing ? onOpenExtensionSetup : onBridgeAction}
        >
          {extensionMissing ? "Open extension setup" : connection.actionLabel}
          {extensionMissing ? (
            <ArrowRight size={14} />
          ) : connection.externalUrl ? (
            <ArrowUpRight size={14} />
          ) : (
            <RotateCcw size={14} />
          )}
        </Button>
        {connection.externalUrl && (
          <Button
            className={`button secondary${size}`}
            disabled={disabled}
            onClick={onRecheck}
          >
            Check status
          </Button>
        )}
        <Button
          className={`button secondary${size}`}
          disabled={disabled}
          onClick={() => onChoose(demoProblem.titleSlug)}
        >
          Try demo exercise
        </Button>
      </div>
    );
  };
  return (
    <div className="settings-subpage library-page">
      <p className="subpage-description">
        Inspect available problems and launch a specific problem for diagnostics.
      </p>
      <div className="library-tools">
        <TextInput
          aria-label="Search problems"
          value={search}
          placeholder="Search problems by title…"
          onChange={(e) => {
            setSearch(e.target.value);
            setSkip(0);
          }}
        />
        <Select
          aria-label="Filter difficulty"
          value={difficulty || "all"}
          allowDeselect={false}
          onChange={(value) => {
            setDifficulty(value === "all" ? "" : (value ?? ""));
            setSkip(0);
          }}
          data={[
            { value: "all", label: "All difficulties" },
            { value: "EASY", label: "Easy" },
            { value: "MEDIUM", label: "Medium" },
            { value: "HARD", label: "Hard" },
          ]}
        />
      </div>
      {checking && (
        <Panel className="panel problem-list">
          <EmptyState icon={<LoaderCircle className="spin" size={20} />}>
            Checking for Cue2Code Bridge…
          </EmptyState>
        </Panel>
      )}
      {showConnectionActions &&
        (connection.bridgeReachable ? (
          <div className="inline-notice">
            <span>{connectionMessage}</span>
            {connectionActions(true)}
          </div>
        ) : (
          <Panel className="panel problem-list">
            <EmptyState
              icon={<BookOpen size={20} />}
              action={connectionActions(false)}
            >
              <span>{connectionMessage}</span>
            </EmptyState>
          </Panel>
        ))}
      {error && (
        <Panel className="panel problem-list">
          <EmptyState
            icon={<AlertTriangle size={20} />}
            action={
              <Button
                className="button secondary"
                onClick={() => setRetry((value) => value + 1)}
              >
                Retry problem list <RotateCcw size={14} />
              </Button>
            }
          >
            <span role="status">{error}</span>
          </EmptyState>
        </Panel>
      )}
      {(data || awaitingList) && (
        <Panel className="panel problem-list" aria-busy={awaitingList || loading}>
          <div className="table-header">
            <span>Problem {data && loading && <span role="status">· Updating…</span>}</span>
            <span>Difficulty</span>
            <span>Access</span>
          </div>
          {data?.questions?.map((p: any) => (
            <Button
              className="problem-row"
              key={p.titleSlug}
              disabled={disabled || loading}
              onClick={() => onChoose(p.titleSlug)}
            >
              <span>
                <small>
                  {p.questionFrontendId.padStart?.(3, "0") ??
                    p.questionFrontendId}
                </small>
                <strong>{p.title}</strong>
              </span>
              <span className={"difficulty " + p.difficulty.toLowerCase()}>
                {p.difficulty}
              </span>
              <span className="problem-access">
                {p.isPaidOnly ? "Premium" : "Available"}
                <ChevronRight size={16} />
              </span>
            </Button>
          ))}
          {awaitingList && (
            <div role="status" aria-label="Loading problems">
              {Array.from({ length: 10 }, (_, index) => (
                <div className="problem-row" key={index} aria-hidden="true">
                  <span className="loading-shape" />
                  <span className="loading-shape" />
                  <span className="loading-shape" />
                </div>
              ))}
            </div>
          )}
          {!loading && data?.questions?.length === 0 && (
            <EmptyState>No problems matched. Try another search.</EmptyState>
          )}
        </Panel>
      )}
      {data?.totalNum > 0 && (
        <div className="pagination">
          <span>
            {`${skip + 1}–${Math.min(skip + 20, data.totalNum)} of ${data.totalNum} problems`}
          </span>
          <div>
            <Button
              className="icon-button"
              aria-label="Previous page"
              disabled={skip === 0 || loading}
              onClick={() => setSkip(Math.max(0, skip - 20))}
            >
              <ChevronLeft size={16} />
            </Button>
            <Button
              className="icon-button"
              aria-label="Next page"
              disabled={!data || skip + 20 >= data.totalNum || loading}
              onClick={() => setSkip(skip + 20)}
            >
              <ChevronRight size={16} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
