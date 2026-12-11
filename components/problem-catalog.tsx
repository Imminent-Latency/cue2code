"use client";
import { Button, EmptyState, PageHeader, Panel, TextInput } from "./ui";
import { useManagedToast } from "./overlay-toast";
import { useEffect, useState } from "react";
import { Select } from "@mantine/core";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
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
  useEffect(() => {
    if (!connection.bridgeReachable) {
      setLoading(false);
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
  ]);
  const showConnectionActions =
    !connection.isSignedIn && connection.kind !== "checking";
  const offline = !data && !loading && !connection.bridgeReachable;

  useManagedToast(
    "problem-catalog-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss catalog error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );

  return (
    <div className="page-content">
      <PageHeader title="Problem library" />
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
      {offline && (
        <Panel className="panel problem-list">
          <EmptyState
            icon={<BookOpen size={20} />}
            action={
              showConnectionActions && (
                <div className="connection-actions library-banner-actions">
                  <Button
                    className="button primary"
                    disabled={disabled}
                    onClick={connection.kind === "extension-missing" ? onOpenExtensionSetup : onBridgeAction}
                  >
                    {connection.kind === "extension-missing" ? "Open extension setup" : connection.actionLabel}
                    {connection.externalUrl ? (
                      <ArrowUpRight size={14} />
                    ) : (
                      <ArrowRight size={14} />
                    )}
                  </Button>
                  {connection.externalUrl && (
                    <Button
                      className="button secondary"
                      disabled={disabled}
                      onClick={onRecheck}
                    >
                      Check status
                    </Button>
                  )}
                  <Button
                    className="button secondary"
                    disabled={disabled}
                    onClick={() => onChoose(demoProblem.titleSlug)}
                  >
                    Try demo exercise
                  </Button>
                </div>
              )
            }
          >
            <span>
              {showConnectionActions
                ? `${connection.label}. ${connection.detail}`
                : "Connect the browser bridge to browse problems."}
            </span>
          </EmptyState>
        </Panel>
      )}
      {(data || loading) && (
        <Panel className="panel problem-list">
          <div className="table-header">
            <span>Problem</span>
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
                <ArrowUpRight size={16} />
              </span>
            </Button>
          ))}
          {loading && (
            <EmptyState icon={<LoaderCircle className="spin" size={20} />}>
              Loading problems…
            </EmptyState>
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
