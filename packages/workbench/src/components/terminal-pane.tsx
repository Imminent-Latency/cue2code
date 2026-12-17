"use client";

import { Button, Select, TextInput } from "@mantine/core";
import { LoaderCircle, Play, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

export type TerminalLiveRun = {
  phase: "compiling" | "running";
  command: string;
  stdout: string;
  stderr: string;
  compileMs?: number;
};

export type TerminalRunRecord = {
  id: string;
  status: string;
  command?: string;
  label?: string;
  compileError?: string;
  stdout: string;
  stderr: string;
  compileMs?: number;
  runMs?: number;
  exitCode?: number | null;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
};

export function TerminalPane({
  busy = false,
  liveRun,
  runs,
  selectedRunId,
  cleared = false,
  argsValue,
  argsPlaceholder = "Args",
  argsLabel = "Program arguments",
  showRun = true,
  compileLabel = "Compiling…",
  readyTitle = "$ Ready",
  readyHint = "Click Run to execute.",
  toolbarExtras,
  bottomSlot,
  onArgsChange,
  onRun,
  onStop,
  onClear,
  onSelectRun,
}: {
  busy?: boolean;
  liveRun?: TerminalLiveRun | null;
  runs: TerminalRunRecord[];
  selectedRunId?: string;
  cleared?: boolean;
  argsValue?: string;
  argsPlaceholder?: string;
  /** Accessible name for the input (a host that feeds it to stdin can say so). */
  argsLabel?: string;
  /** Omit the idle Run button for hosts whose toolbar already has Run; Stop still shows while busy. */
  showRun?: boolean;
  compileLabel?: string;
  readyTitle?: ReactNode;
  readyHint?: ReactNode;
  toolbarExtras?: ReactNode;
  bottomSlot?: ReactNode;
  onArgsChange?: (value: string) => void;
  onRun: () => void;
  onStop: () => void;
  onClear: () => void;
  onSelectRun: (runId: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectedRun = runs.find((r) => r.id === selectedRunId) ?? runs.at(-1);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [liveRun?.stdout, liveRun?.stderr, liveRun?.phase, selectedRun?.id]);

  return (
    <div className="aoc-terminal-pane">
      <div className="aoc-terminal-bar">
        {onArgsChange && (
          <div className="aoc-terminal-args">
            <TextInput
              aria-label={argsLabel}
              placeholder={argsPlaceholder}
              size="xs"
              value={argsValue ?? ""}
              onChange={(e) => onArgsChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) {
                  e.preventDefault();
                  onRun();
                }
              }}
            />
          </div>
        )}
        {busy ? (
          <Button
            variant="default"
            size="xs"
            className="button secondary compact stop-agent"
            onClick={onStop}
          >
            <Square size={14} fill="currentColor" /> Stop
          </Button>
        ) : showRun ? (
          <Button
            variant="filled"
            size="xs"
            className="button primary compact"
            onClick={onRun}
          >
            <Play size={14} /> Run
          </Button>
        ) : null}
        <Button
          variant="subtle"
          size="xs"
          className="button ghost compact"
          onClick={onClear}
          title="Clear terminal output"
        >
          <Trash2 size={14} /> Clear
        </Button>
        {toolbarExtras}
        {!cleared && runs.length > 0 && selectedRun && (
          <Select
            className="aoc-terminal-history"
            aria-label="Terminal run history"
            size="xs"
            allowDeselect={false}
            value={selectedRun.id}
            onChange={(v) => v && onSelectRun(v)}
            data={[...runs].reverse().map((r) => ({
              value: r.id,
              label: r.label ?? r.command ?? r.id,
            }))}
            comboboxProps={{ withinPortal: false }}
          />
        )}
      </div>

      <div ref={scrollRef} className="aoc-terminal-screen" aria-live="polite">
        {liveRun ? (
          <>
            <div className="aoc-term-cmd">
              <span>$ {liveRun.command}</span>
              <span className="aoc-term-status">
                <LoaderCircle size={14} className="spin" />
                {liveRun.phase === "compiling" ? compileLabel : "Running…"}
              </span>
            </div>
            {liveRun.stdout && (
              <pre className="aoc-term-stdout">{liveRun.stdout}</pre>
            )}
            {liveRun.stderr && (
              <pre className="aoc-term-stderr">{liveRun.stderr}</pre>
            )}
          </>
        ) : !cleared && selectedRun ? (
          <>
            <div className="aoc-term-cmd">
              <span>$ {selectedRun.command || selectedRun.label || "run"}</span>
              {(selectedRun.compileMs !== undefined ||
                selectedRun.runMs !== undefined) && (
                <span className="aoc-term-timing">
                  {selectedRun.compileMs !== undefined
                    ? `compile ${selectedRun.compileMs} ms`
                    : ""}
                  {selectedRun.runMs !== undefined
                    ? `${selectedRun.compileMs !== undefined ? " · " : ""}run ${selectedRun.runMs} ms`
                    : ""}
                </span>
              )}
            </div>
            {selectedRun.compileError && (
              <pre className="aoc-term-compile-err">
                {selectedRun.compileError}
              </pre>
            )}
            {selectedRun.stdout && (
              <pre className="aoc-term-stdout">
                {selectedRun.stdout}
                {selectedRun.stdoutTruncated
                  ? "\n… (stdout truncated at 256 KB)"
                  : ""}
              </pre>
            )}
            {selectedRun.stderr && (
              <pre className="aoc-term-stderr">
                {selectedRun.stderr}
                {selectedRun.stderrTruncated
                  ? "\n… (stderr truncated at 256 KB)"
                  : ""}
              </pre>
            )}
            <div
              className={
                "aoc-term-meta" + (selectedRun.status === "ok" ? "" : " error")
              }
            >
              {selectedRun.status === "compile-error"
                ? `[compile failed${selectedRun.compileMs !== undefined ? ` in ${selectedRun.compileMs} ms` : ""}]`
                : selectedRun.status === "timeout"
                  ? `[timed out${selectedRun.runMs !== undefined ? ` after ${selectedRun.runMs} ms` : ""}]`
                  : `[exited with code ${selectedRun.exitCode ?? (selectedRun.status === "ok" ? 0 : 1)}${selectedRun.runMs !== undefined ? ` in ${selectedRun.runMs} ms` : ""}]`}
            </div>
          </>
        ) : (
          <>
            <div className="aoc-term-empty">{readyTitle}</div>
            <div className="aoc-term-hint">{readyHint}</div>
          </>
        )}
      </div>

      {bottomSlot}
    </div>
  );
}
