"use client";
import { useEffect, useRef, useState } from "react";
import { Button as MantineButton } from "@mantine/core";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  RotateCcw,
} from "lucide-react";
import { Button, Panel } from "./ui";
import { ConnectionLine } from "./connections-view";
import { ReportProblemButton } from "./report-problem";
import { getStoreExtensionId } from "@/lib/browser";
import {
  chromeWebStoreUrl,
  EXTENSION_NAME,
  EXTENSION_RELEASES_URL,
  EXTENSION_SETUP_STAGES,
  furthestOpenStage,
  sitesAwaitingAccess,
  type ExtensionSetup,
  type ExtensionSetupLine,
  type ExtensionSetupStageId,
  type ExtensionSiteId,
} from "@/lib/extension-setup";

// Extension setup, one stage at a time: install, site access, sign in.
// `ExtensionSetupWizard` is the standalone screen; the welcome onboarding
// embeds `ExtensionSetupStage` for whichever stage is next.

const WATCH_MS = 3_000;

/**
 * Re-probes the extension while a setup screen is open, so the screen moves on
 * by itself when the extension is installed or a site is allowed. It asks the
 * extension only (never the app server), only for sites still waiting for
 * access, and only while the tab is visible.
 */
export function useExtensionSetupWatch(
  setup: ExtensionSetup,
  onBackgroundCheck: (site: ExtensionSiteId) => void,
  enabled = true,
) {
  const awaiting = sitesAwaitingAccess(setup).join(",");
  const check = useRef(onBackgroundCheck);
  check.current = onBackgroundCheck;
  useEffect(() => {
    if (!enabled || !awaiting) return;
    const sites = awaiting.split(",") as ExtensionSiteId[];
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      for (const site of sites) check.current(site);
    }, WATCH_MS);
    return () => clearInterval(timer);
  }, [awaiting, enabled]);
}

/** Store listing of the extension this build was configured with, if it has one. */
export function extensionStoreUrl(): string | undefined {
  const id = getStoreExtensionId();
  return id ? chromeWebStoreUrl(id) : undefined;
}

function StatusLine({ line }: { line: ExtensionSetupLine }) {
  return (
    <ConnectionLine
      ok={line.tone === "ok"}
      tone={line.tone}
      label={line.label}
      detail={line.detail}
    />
  );
}

export type ExtensionSetupStageProps = {
  stage: ExtensionSetupStageId;
  setup: ExtensionSetup;
  busy?: boolean;
  /** Store listing to install from. Without one the steps point at the published package. */
  storeUrl?: string;
  onSignIn: (site: ExtensionSiteId) => void;
};

export function ExtensionSetupStage({
  stage,
  setup,
  busy = false,
  storeUrl,
  onSignIn,
}: ExtensionSetupStageProps) {
  if (stage === "install") {
    return (
      <div className="extension-stage">
        <div className="onboarding-connection-list" aria-live="polite">
          <div className="onboarding-connection-row">
            <StatusLine line={setup.installLine} />
          </div>
        </div>
        {setup.presence === "missing" && (
          <>
            {storeUrl ? (
              <ol className="extension-steps">
                <li>
                  Open <strong>{EXTENSION_NAME}</strong> in the Chrome Web Store
                  and choose <strong>Add to Chrome</strong>. Edge, Brave and
                  other Chromium browsers install from the same page.
                </li>
                <li>
                  A setup tab opens when the install finishes. Keep it for the
                  next step.
                </li>
                <li>Come back to this tab. It moves on by itself.</li>
              </ol>
            ) : (
              <ol className="extension-steps">
                <li>
                  Download the <strong>{EXTENSION_NAME}</strong> package from
                  the download page and unzip it. In a local checkout, use the{" "}
                  <code>spikes/leetcode/extension</code> folder instead.
                </li>
                <li>
                  Open <code>chrome://extensions</code> (in Edge,{" "}
                  <code>edge://extensions</code>), turn on{" "}
                  <strong>Developer mode</strong>, choose{" "}
                  <strong>Load unpacked</strong> and select that folder. A
                  setup tab opens; keep it for the next step.
                </li>
                <li>Come back to this tab. It moves on by itself.</li>
              </ol>
            )}
            <div className="connection-actions">
              <MantineButton
                component="a"
                href={storeUrl ?? EXTENSION_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                variant="filled"
                size="sm"
                className="button primary"
              >
                {storeUrl ? "Open Chrome Web Store" : "Open the download page"}{" "}
                <ArrowUpRight size={16} />
              </MantineButton>
            </div>
          </>
        )}
      </div>
    );
  }

  if (stage === "access") {
    const allGranted = setup.sites.every((s) => s.access === "granted");
    return (
      <div className="extension-stage">
        <div className="onboarding-connection-list" aria-live="polite">
          {setup.sites.map((site) => (
            <div key={site.id} className="onboarding-connection-row">
              <StatusLine line={site.accessLine} />
            </div>
          ))}
        </div>
        {!allGranted && (
          <ol className="extension-steps">
            <li>
              Go to the <strong>{EXTENSION_NAME} setup</strong> tab that opened
              after the install. If you closed it, open your browser&apos;s
              extensions page, choose <strong>Details</strong> on{" "}
              {EXTENSION_NAME}, then <strong>Extension options</strong>.
            </li>
            <li>
              Choose <strong>Connect LeetCode</strong>,{" "}
              <strong>Connect Advent of Code</strong> or both, and approve the
              browser prompt.
            </li>
            <li>Come back to this tab. It moves on by itself.</li>
          </ol>
        )}
      </div>
    );
  }

  return (
    <div className="extension-stage">
      <div
        className="onboarding-connection-list extension-signin-list"
        aria-live="polite"
      >
        {setup.sites.map((site) => (
          <div key={site.id} className="onboarding-connection-row">
            <StatusLine line={site.sessionLine} />
            {site.signInLabel && (
              <div className="connection-actions">
                <Button
                  className="button primary compact"
                  disabled={busy}
                  onClick={() => onSignIn(site.id)}
                >
                  {site.signInLabel} <ArrowUpRight size={14} />
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The three stages on one line, for a screen that shows a single stage. */
export function ExtensionStageTrail({
  setup,
  current,
}: {
  setup: ExtensionSetup;
  current: ExtensionSetupStageId;
}) {
  return (
    <ol className="extension-stage-trail" aria-label="Extension setup stages">
      {EXTENSION_SETUP_STAGES.map((s, i) => {
        const done = setup.done[s.id];
        const active = s.id === current;
        return (
          <li
            key={s.id}
            className={
              active
                ? "extension-stage-chip active"
                : done
                  ? "extension-stage-chip done"
                  : "extension-stage-chip"
            }
            aria-current={active ? "step" : undefined}
          >
            <span className="onboarding-step-num">
              {done ? <Check size={14} aria-label="Done" /> : i + 1}
            </span>
            <span>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export type ExtensionSetupWizardProps = {
  setup: ExtensionSetup;
  busy?: boolean;
  onCheck: () => void;
  onBackgroundCheck: (site: ExtensionSiteId) => void;
  onSignIn: (site: ExtensionSiteId) => void;
  onClose: () => void;
};

export default function ExtensionSetupWizard({
  setup,
  busy = false,
  onCheck,
  onBackgroundCheck,
  onSignIn,
  onClose,
}: ExtensionSetupWizardProps) {
  // null follows the setup: the screen shows whichever stage is next and moves
  // on when the extension reports progress. Choosing a stage by hand pins it.
  const [chosen, setChosen] = useState<number | null>(null);
  useExtensionSetupWatch(setup, onBackgroundCheck);

  const furthest = furthestOpenStage(setup);
  const index = Math.min(chosen ?? furthest, furthest);
  const stage = EXTENSION_SETUP_STAGES[index];
  const last = index === EXTENSION_SETUP_STAGES.length - 1;
  const total = EXTENSION_SETUP_STAGES.length;
  const go = (next: number) => setChosen(next >= furthest ? null : next);
  const storeUrl = extensionStoreUrl();
  // Says why Continue is off; a browser that cannot run the extension already
  // says so in its status line.
  const waitingFor = setup.done[stage.id]
    ? ""
    : stage.id === "access"
      ? "Waiting for site access"
      : setup.presence === "missing" || setup.presence === "checking"
        ? "Waiting for the extension"
        : "";

  return (
    <div className="onboarding-shell extension-setup-shell">
      <header className="onboarding-topbar">
        <div className="onboarding-brand">
          <span>
            cue2<span className="brand-light">code</span>
          </span>
        </div>

        <nav
          className="onboarding-progress"
          aria-label={`Extension setup step ${index + 1} of ${total}`}
        >
          <div className="onboarding-step-nav">
            {EXTENSION_SETUP_STAGES.map((s, i) => {
              const done = setup.done[s.id];
              const active = i === index;
              const open = i <= furthest;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={!open || active}
                  onClick={() => go(i)}
                  className={
                    active
                      ? "onboarding-step-item active"
                      : done
                        ? "onboarding-step-item done"
                        : open
                          ? "onboarding-step-item open"
                          : "onboarding-step-item"
                  }
                  aria-current={active ? "step" : undefined}
                >
                  <span className="onboarding-step-num">
                    {done ? <Check size={14} aria-label="Done" /> : i + 1}
                  </span>
                  <span className="onboarding-step-label">{s.label}</span>
                </button>
              );
            })}
          </div>
          <span className="onboarding-step-compact small">
            Step {index + 1} of {total} · {stage.label}
          </span>
        </nav>

        <div className="onboarding-topbar-actions">
          <ReportProblemButton compact />
          <Button className="text-button" onClick={onClose}>
            Close
          </Button>
        </div>
      </header>

      <main className="onboarding-stage">
        <Panel className="panel onboarding-card">
          <div className="onboarding-step">
            <div className="onboarding-step-header">
              <h1>{stage.title}</h1>
              <p>{stage.description}</p>
            </div>
            <ExtensionSetupStage
              stage={stage.id}
              setup={setup}
              busy={busy}
              storeUrl={storeUrl}
              onSignIn={onSignIn}
            />
          </div>

          <div className="onboarding-footer">
            <div>
              {index > 0 && (
                <Button
                  className="button secondary"
                  onClick={() => go(index - 1)}
                >
                  <ArrowLeft size={16} /> Back
                </Button>
              )}
            </div>
            <div className="onboarding-footer-right">
              {!last && waitingFor && (
                <span className="small extension-footer-hint">
                  {waitingFor}
                </span>
              )}
              <Button
                className="button secondary"
                disabled={busy}
                onClick={onCheck}
              >
                Check again <RotateCcw size={16} />
              </Button>
              {last ? (
                <Button
                  className={
                    setup.complete ? "button primary" : "button secondary"
                  }
                  onClick={onClose}
                >
                  Done
                </Button>
              ) : (
                <Button
                  className="button primary"
                  disabled={!setup.done[stage.id]}
                  onClick={() => go(index + 1)}
                >
                  Continue <ArrowRight size={16} />
                </Button>
              )}
            </div>
          </div>
        </Panel>
      </main>
    </div>
  );
}
