"use client";
import { useEffect, useRef, useState } from "react";
import { Button as MantineButton, NativeSelect } from "@mantine/core";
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
import { bridge, getStoreExtensionId } from "@/lib/browser";
import ExtensionUpdateStatus from "./extension-update";
import { getFirefoxStoreListing } from "@/lib/extension-updates";
import {
  chromeWebStoreUrl,
  detectExtensionInstallBrowser,
  EXTENSION_INSTALL_BROWSERS,
  EXTENSION_NAME,
  EXTENSION_RELEASES_URL,
  EXTENSION_SETUP_STAGES,
  furthestOpenStage,
  sitesAwaitingAccess,
  type ExtensionInstallBrowser,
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

function ExtensionInstallLink({ href, children }: { href: string; children: string }) {
  return (
    <MantineButton
      component="a"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      variant="filled"
      size="sm"
      className="button primary"
    >
      {children} <ArrowUpRight size={16} />
    </MantineButton>
  );
}

const chromiumInstallSteps = {
  chrome: { extensionsPage: "chrome://extensions", storeButton: "Add to Chrome" },
  edge: { extensionsPage: "edge://extensions", storeButton: "Get extension" },
  brave: { extensionsPage: "brave://extensions", storeButton: "Add to Brave" },
  chromium: { extensionsPage: null, storeButton: null },
} satisfies Record<Exclude<ExtensionInstallBrowser, "firefox">, {
  extensionsPage: string | null;
  storeButton: string | null;
}>;

export function ExtensionInstallInstructions({
  browser,
  storeUrl,
  checkingStore = false,
}: {
  browser: ExtensionInstallBrowser;
  storeUrl?: string;
  checkingStore?: boolean;
}) {
  const firefox = browser === "firefox";
  const chromium = firefox ? null : chromiumInstallSteps[browser];
  const storeName = firefox ? "Firefox Add-ons" : "Chrome Web Store";
  const storeButton = firefox ? "Add to Firefox" : chromium?.storeButton;
  const manualSteps = (
    <>
      {firefox ? (
        <ol className="extension-steps">
          <li>Download the <strong>Firefox ZIP</strong> from Extension releases. From a local checkout, run <code>npm run leetcode:extension:pack</code> to build it.</li>
          <li>In desktop Firefox 142 or later, open <code>about:debugging#/runtime/this-firefox</code>, choose <strong>Load Temporary Add-on</strong>, and select the ZIP.</li>
          <li>Refresh Cue2Code in Firefox. Temporary add-ons are removed when Firefox closes.</li>
        </ol>
      ) : (
        <ol className="extension-steps">
          <li>Download and unzip the <strong>sideload ZIP</strong> from Extension releases. From a local checkout, use <code>spikes/leetcode/extension</code>.</li>
          <li>
            {chromium?.extensionsPage ? <>Open <code>{chromium.extensionsPage}</code></> : <>Open your browser’s extensions page</>}, turn on{" "}
            <strong>Developer mode</strong>, choose <strong>Load unpacked</strong>, and select the folder containing <code>manifest.json</code>.
          </li>
          <li>Return to Cue2Code in that browser to grant site access.</li>
        </ol>
      )}
      <div className="connection-actions">
        <ExtensionInstallLink href={EXTENSION_RELEASES_URL}>Extension releases</ExtensionInstallLink>
      </div>
    </>
  );

  if (!storeUrl && !checkingStore) return manualSteps;
  return (
    <>
      {checkingStore && <p className="small" role="status">Checking Firefox Add-ons…</p>}
      {storeUrl && (
        <>
          <ol className="extension-steps">
            <li>
              Open {storeName} and {storeButton ? <>choose <strong>{storeButton}</strong></> : "use your browser’s install button"}.
              {browser === "edge" && <> If prompted, choose <strong>Allow extensions from other stores</strong>.</>}
            </li>
            <li>Return to Cue2Code in that browser to grant site access.</li>
          </ol>
          <div className="connection-actions">
            <ExtensionInstallLink href={storeUrl}>{`Open ${storeName}`}</ExtensionInstallLink>
          </div>
        </>
      )}
      <details className="extension-manual-install">
        <summary>Install manually</summary>
        {manualSteps}
      </details>
    </>
  );
}

export type ExtensionSetupStageProps = {
  stage: ExtensionSetupStageId;
  setup: ExtensionSetup;
  busy?: boolean;
  /** Store listing to install from. Without one the steps point at the published package. */
  storeUrl?: string;
  onSignIn: (site: ExtensionSiteId) => void;
  onAddMore?: () => void;
};

export function ExtensionSetupStage({
  stage,
  setup,
  busy = false,
  storeUrl,
  onSignIn,
  onAddMore,
}: ExtensionSetupStageProps) {
  const [detectedBrowser, setDetectedBrowser] = useState<ExtensionInstallBrowser>();
  const [selectedBrowser, setSelectedBrowser] = useState<ExtensionInstallBrowser>();
  const [showOtherBrowser, setShowOtherBrowser] = useState(false);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [firefoxStoreUrl, setFirefoxStoreUrl] = useState<string | null>();
  const browser = selectedBrowser ?? (setup.presence === "detected" ? undefined : detectedBrowser);
  const showInstallGuide = setup.presence === "missing" ||
    setup.presence === "unsupported" ||
    (setup.presence === "detected" && showOtherBrowser);
  useEffect(() => setDetectedBrowser(detectExtensionInstallBrowser(navigator)), []);
  useEffect(() => {
    if (browser !== "firefox" || stage !== "install" || !showInstallGuide || firefoxStoreUrl !== undefined) return;
    let active = true;
    void getFirefoxStoreListing().then((url) => { if (active) setFirefoxStoreUrl(url ?? null); });
    return () => { active = false; };
  }, [browser, stage, showInstallGuide, firefoxStoreUrl]);

  if (stage === "install") {
    return (
      <div className="extension-stage">
        <div className="onboarding-connection-list" aria-live="polite">
          <div className="onboarding-connection-row">
            <StatusLine line={setup.installLine} />
          </div>
        </div>
        {setup.version && <ExtensionUpdateStatus key={setup.version} version={setup.version} />}
        {setup.presence === "detected" && (
          <div className="connection-actions">
            <Button
              className="button secondary compact"
              aria-expanded={showOtherBrowser}
              onClick={() => setShowOtherBrowser(!showOtherBrowser)}
            >
              Install in another browser
            </Button>
          </div>
        )}
        {showInstallGuide && (
          <>
            <NativeSelect
              className="extension-install-browser"
              label="Browser for installation"
              value={browser ?? ""}
              data={[
                { value: "", label: "Choose a desktop browser", disabled: true },
                ...Object.entries(EXTENSION_INSTALL_BROWSERS).map(([value, label]) => ({ value, label })),
              ]}
              onChange={(event) => setSelectedBrowser(event.currentTarget.value as ExtensionInstallBrowser)}
            />
            {browser && (
              <ExtensionInstallInstructions
                browser={browser}
                storeUrl={browser === "firefox" ? firefoxStoreUrl ?? undefined : storeUrl}
                checkingStore={browser === "firefox" && firefoxStoreUrl === undefined}
              />
            )}
          </>
        )}
      </div>
    );
  }

  if (stage === "access") {
    const firefox = detectedBrowser === "firefox";
    const practiceSites = setup.sites.filter((s) => s.category === "site");
    const localAiSites = setup.sites.filter((s) => s.category === "local-ai");
    const allGranted = setup.sites.every(
      (s) => s.access === "granted" || s.access === "unsupported",
    );
    return (
      <div className="extension-stage">
        <div className="extension-access-group">
          <h3 className="extension-access-group-title">Connected sites</h3>
          <div className="onboarding-connection-list" aria-live="polite">
            {practiceSites.map((site) => (
              <div key={site.id} className="onboarding-connection-row">
                <StatusLine line={site.accessLine} />
              </div>
            ))}
          </div>
        </div>
        {localAiSites.length > 0 && (
          <div className="extension-access-group">
            <h3 className="extension-access-group-title">Local AI &amp; agents</h3>
            <div className="onboarding-connection-list" aria-live="polite">
              {localAiSites.map((site) => (
                <div key={site.id} className="onboarding-connection-row">
                  <StatusLine line={site.accessLine} />
                </div>
              ))}
            </div>
          </div>
        )}
        {!allGranted && (
          <ol className="extension-steps">
            <li>
              {firefox ? (
                <>Open the extension’s preferences from <code>about:addons</code>, or click <strong>Open extension options</strong> below.</>
              ) : (
                <>Go to the <strong>{EXTENSION_NAME} setup</strong> tab (or click <strong>Open extension options</strong> below). If you closed it, open your browser&apos;s extensions page, choose <strong>Details</strong> on {EXTENSION_NAME}, then <strong>Extension options</strong>.</>
              )}
            </li>
            <li>
              Choose <strong>Connected sites</strong> (LeetCode, Advent of Code,
              Systems Check) or <strong>Local AI &amp; agents</strong> (Local
              Ollama, Local coding agents), click <strong>Allow access</strong>,
              and approve the browser prompt.
            </li>
            <li>Come back to this tab. It moves on by itself.</li>
          </ol>
        )}
        {setup.presence === "detected" && !allGranted && (
          <div className="connection-actions">
            <Button className="button secondary" onClick={() => {
              setOptionsFailed(false);
              void bridge("openOptions").catch(() => setOptionsFailed(true));
            }}>
              Open extension options <ArrowUpRight size={16} />
            </Button>
            {optionsFailed && (
              <small role="status">
                {firefox
                  ? "Open Cue2Code Bridge preferences from about:addons."
                  : "Open Extension options from your browser’s extensions page."}
              </small>
            )}
          </div>
        )}
      </div>
    );
  }

  const allowedSignInSites = setup.sites.filter(
    (site) => site.access === "granted" && site.requiresSignIn !== false,
  );
  const allowedNoSignInSites = setup.sites.filter(
    (site) => site.access === "granted" && site.requiresSignIn === false,
  );
  const visibleSignInSites =
    allowedSignInSites.length > 0 ? allowedSignInSites : allowedNoSignInSites;
  const hasUnallowedSites = setup.sites.some(
    (site) => site.access !== "granted" && site.access !== "unsupported",
  );

  return (
    <div className="extension-stage">
      <div
        className="onboarding-connection-list extension-signin-list"
        aria-live="polite"
      >
        {visibleSignInSites.length > 0 ? (
          visibleSignInSites.map((site) => (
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
          ))
        ) : (
          <div className="onboarding-connection-row">
            <StatusLine
              line={{
                tone: "pending",
                label: "No sites allowed yet",
                detail:
                  "Allow access to a site in the extension before signing in.",
              }}
            />
          </div>
        )}
      </div>
      {hasUnallowedSites && onAddMore && (
        <div className="connection-actions">
          <Button
            className="button secondary compact"
            disabled={busy}
            onClick={onAddMore}
          >
            Add more <ArrowRight size={14} />
          </Button>
        </div>
      )}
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
  initialStage?: ExtensionSetupStageId;
  busy?: boolean;
  onCheck: () => void;
  onBackgroundCheck: (site: ExtensionSiteId) => void;
  onSignIn: (site: ExtensionSiteId) => void;
  onClose: () => void;
};

export default function ExtensionSetupWizard({
  setup,
  initialStage,
  busy = false,
  onCheck,
  onBackgroundCheck,
  onSignIn,
  onClose,
}: ExtensionSetupWizardProps) {
  // null follows the setup: the screen shows whichever stage is next and moves
  // on when the extension reports progress. Choosing a stage by hand pins it.
  const [chosen, setChosen] = useState<number | null>(() => {
    if (!initialStage) return null;
    const idx = EXTENSION_SETUP_STAGES.findIndex((s) => s.id === initialStage);
    return idx >= 0 ? idx : null;
  });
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
              onAddMore={() => go(1)}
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
