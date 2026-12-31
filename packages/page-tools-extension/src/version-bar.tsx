import {
  Camera,
  LayoutGrid,
  LoaderCircle,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { randomId, type AcpAgentTarget } from "@cue2code/page-tools";
import { useEffect, useRef, useState } from "react";
import { sendBg } from "./bg-client";
import { ConfirmButton } from "./confirm-button";
import {
  withDescendants,
  type PreviewInfo,
  type ProjectCopy,
  type VersionReview,
} from "./project-copies";
import type { BgRequest, ShowVersionResponse } from "./protocol";
import { tip } from "./tooltip";

/** Apply waits this long after its version changed by itself, so a click cannot hit the new one. */
const APPLY_PAUSE_MS = 1000;

/** A version to look at before it runs. `commit` is null for the project as it is. */
export type PendingReview = { commit: string | null; review: VersionReview };

export function versionTitle(copy: ProjectCopy, commit: string | null): string {
  const version = copy.versions.find((v) => v.commit === commit);
  if (!version) return "Current";
  return version.name ? `${version.label} · ${version.name}` : version.label;
}

/** The version the user chose last, undefined for the newest one, whatever that is by then. */
export function pickedVersion(
  copy: ProjectCopy | undefined,
  picked: string | null | undefined,
): string | null | undefined {
  const exists = picked === null || copy?.versions.some((v) => v.commit === picked);
  return exists ? picked : undefined;
}

function previewStatus(preview: PreviewInfo, isPreviewPage: boolean): string {
  if (preview.picturing) {
    const { done, total } = preview.picturing;
    return `Taking pictures: ${done} of ${total}. The preview tab has to stay in front.`;
  }
  if (preview.status === "preparing") return "Running the prepare command. This can take minutes.";
  if (preview.status === "starting") return "Starting the preview…";
  if (preview.dataCarriedOver) {
    return preview.canReset
      ? "Data changed in one version is also in the others. Reset it to compare from the same start."
      : "Data changed in one version is also in the others.";
  }
  return isPreviewPage ? "" : "The preview is open in another tab.";
}

/** Switches the preview between a chat's versions, and applies or discards them. */
export function VersionBar({
  chatId,
  copy,
  folder,
  preview,
  isPreviewPage,
  running,
  selected,
  onPick,
  onShow,
  overviewOpen,
  onToggleOverview,
}: {
  chatId: string;
  copy: ProjectCopy;
  folder: string;
  /** This chat's preview. */
  preview: PreviewInfo | null;
  isPreviewPage: boolean;
  /** The chat's agent is working. */
  running: boolean;
  /** The version in the preview or picked last. The next message continues from it. */
  selected: string | null;
  onPick: (commit: string | null) => void;
  onShow: (commit: string | null) => Promise<void>;
  overviewOpen: boolean;
  onToggleOverview: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** The newest version when the user last chose what to see. */
  const [seenNewest, setSeenNewest] = useState(copy.versions.at(-1)?.commit);
  /** The version the user picked here, or has had time to notice. */
  const [noticed, setNoticed] = useState(selected);
  useEffect(() => {
    if (noticed === selected) return;
    const timer = setTimeout(() => setNoticed(selected), APPLY_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [noticed, selected]);
  const isReady = preview?.status === "ready";
  const isStarting =
    preview?.status === "preparing" ||
    preview?.status === "starting" ||
    Boolean(preview?.picturing);
  const version = copy.versions.find((v) => v.commit === selected);
  const newest = copy.versions.at(-1);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const send = (req: BgRequest) => run(() => sendBg(req));
  const show = (commit: string | null) => {
    setSeenNewest(newest?.commit);
    return run(() => onShow(commit));
  };

  const failure = preview?.status === "failed" ? (preview.message ?? "The preview failed.") : "";
  const problem = error || failure;
  const note =
    isReady && !isStarting && newest && newest.commit !== seenNewest && newest.commit !== selected
      ? `${versionTitle(copy, newest.commit)} is ready. Click ${newest.label} to see it here.`
      : preview && !problem
        ? previewStatus(preview, isPreviewPage)
        : "";
  const dropped = version ? withDescendants(copy.versions, version.commit).size : 0;

  return (
    <div className="pt-version-bar" role="region" aria-label="Versions of this change">
      <div className="pt-version-row">
        <div className="pt-work-tools pt-version-list" role="group" aria-label="Version">
          {[null, ...copy.versions.map((v) => v.commit)].map((commit) => {
            const item = copy.versions.find((v) => v.commit === commit);
            return (
              <button
                key={commit ?? "current"}
                type="button"
                className={`pt-btn${commit === selected ? " is-active" : ""}`}
                aria-pressed={commit === selected}
                {...(item
                  ? tip(versionTitle(copy, commit), item.idea)
                  : tip("Current", "Your project folder as it is now, without this chat's versions."))}
                disabled={busy || isStarting}
                onClick={(e) => {
                  if (!e.nativeEvent.isTrusted) return;
                  setNoticed(commit);
                  if (isReady) void show(commit);
                  else onPick(commit);
                }}
              >
                {item?.label ?? "Current"}
              </button>
            );
          })}
        </div>
        <div className="pt-version-actions">
          {(busy || isStarting) && <LoaderCircle size={14} className="pt-spin" />}
          {copy.versions.length > 0 && (
            <button
              type="button"
              className={`pt-icon-btn${overviewOpen ? " is-active" : ""}`}
              {...tip("Compare", "Shows pictures of all versions side by side.")}
              aria-label="Compare all versions side by side"
              aria-expanded={overviewOpen}
              onClick={onToggleOverview}
            >
              <LayoutGrid size={14} />
            </button>
          )}
          {isReady && preview?.canReset && !isStarting && (
            <ConfirmButton
              label="Reset the preview's data"
              detail="Puts it back to how it was before the first start, so every version starts equal."
              icon={<RotateCcw size={14} />}
              confirmLabel="Reset data?"
              onConfirm={() => void send({ type: "reset_preview", folder, chatId })}
            />
          )}
          {isReady || isStarting ? (
            <button
              type="button"
              className="pt-btn is-subtle"
              {...tip("Stop preview", "Ends the second server. Your versions stay.")}
              onClick={() => void send({ type: "stop_preview", folder, chatId })}
            >
              <Square size={10} fill="currentColor" />
              <span>Stop preview</span>
            </button>
          ) : (
            <button
              type="button"
              className="pt-btn is-subtle"
              disabled={busy}
              onClick={(e) => {
                if (e.nativeEvent.isTrusted) void show(selected);
              }}
              {...tip(
                "Preview",
                "Runs this version on a second server and opens it in a tab. You see what runs first.",
              )}
            >
              <Play size={13} />
              <span>Preview</span>
            </button>
          )}
          {version && !running && !isStarting && (
            <ConfirmButton
              key={version.commit}
              label={`Discard ${version.label}`}
              detail="Removes it from this list, with the versions made from it. Your project folder stays as it is."
              icon={<Trash2 size={14} />}
              confirmLabel={
                dropped > 1
                  ? `Discard ${version.label} and ${dropped - 1} made from it?`
                  : `Discard ${version.label}?`
              }
              onConfirm={() =>
                void send({
                  type: "discard_version",
                  folder,
                  chatId,
                  commit: version.commit,
                })
              }
            />
          )}
          {version && (
            <button
              type="button"
              className="pt-btn is-primary"
              {...tip(
                `Apply ${version.label}`,
                version.commit === copy.applied
                  ? "Already applied. Apply it again if you undid it."
                  : "Makes these changes in your project folder, as edits you can still undo with Git.",
              )}
              disabled={busy || isStarting || noticed !== selected}
              onClick={(e) => {
                if (!e.nativeEvent.isTrusted) return;
                void send({ type: "apply_version", folder, chatId, commit: version.commit });
              }}
            >
              {version.commit === copy.applied
                ? `Apply ${version.label} again`
                : `Apply ${version.label}`}
            </button>
          )}
        </div>
      </div>
      {version?.name && (
        <p className="pt-version-note">
          <strong>{version.name}</strong> {version.idea}
        </p>
      )}
      {problem && (
        <p role="alert" className="pt-error pt-version-error">
          {problem}
        </p>
      )}
      {note && (
        <p role="status" className="pt-muted pt-version-note">
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * What a preview is about to run, before it does. When the project's files do not say how it
 * starts, the chat's agent looks for it. Closing the panel ends that.
 */
export function PreviewReviewPanel({
  pending: { commit, review },
  chatId,
  chatFolder,
  agent,
  copy,
  isRunning,
  onShow,
  onFound,
  onOpenSettings,
  onClose,
}: {
  pending: PendingReview;
  chatId: string;
  /** The project folder the dock shows, which the background compares with the site's. */
  chatFolder: string;
  /** Finds the commands. Null when the chat has no agent on this computer. */
  agent: AcpAgentTarget | null;
  copy: ProjectCopy;
  isRunning: boolean;
  onShow: (commit: string | null, reviewId: string) => void;
  onFound: (review: VersionReview) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}) {
  const { id, commands, found, failure, files, total, folder } = review;
  const title = versionTitle(copy, commit);
  const newSearch = () =>
    agent && {
      type: "find_preview_commands" as const,
      searchId: randomId(),
      folder: chatFolder,
      chatId,
      commit,
      providerId: agent.providerId,
      ...(agent.model ? { model: agent.model } : {}),
    };
  const [search, setSearch] = useState(() => (!commands || found?.isGuess ? newSearch() : null));
  const [searchError, setSearchError] = useState("");
  const onFoundRef = useRef(onFound);
  useEffect(() => {
    onFoundRef.current = onFound;
  });
  useEffect(() => {
    if (!search) return;
    let isGone = false;
    sendBg<ShowVersionResponse>(search).then(
      (answer) => {
        if (isGone) return;
        setSearch(null);
        if (answer.review) onFoundRef.current(answer.review);
      },
      (err: unknown) => {
        if (isGone) return;
        setSearch(null);
        setSearchError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      isGone = true;
      sendBg({ type: "cancel_preview_search", searchId: search.searchId }).catch(() => {
        // The extension was reloaded, and its searches ended with it.
      });
    };
  }, [search]);
  const agentName = agent?.name ?? "The agent";
  /** Saved commands that have not failed need no other ones. */
  const canChange = !commands || Boolean(found || failure);
  return (
    <div className="pt-dock-panel" role="region" aria-label={`Preview ${title}`}>
      <div className="pt-dock-panel-head">
        <span className="pt-dock-panel-title">Preview {title}</span>
        <button
          type="button"
          className="pt-icon-btn"
          aria-label="Close preview details"
          {...tip("Close", undefined, "Esc")}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      <div className="pt-dock-panel-body">
        {search ? (
          <>
            <p className="pt-preview-lead pt-preview-search" role="status">
              <LoaderCircle size={14} className="pt-spin" />
              <span>{agentName} is reading your project to find how it starts.</span>
            </p>
            <p className="pt-muted" style={{ margin: 0 }}>
              It can only read files. You see the command before anything runs.
            </p>
          </>
        ) : commands ? (
          <>
            <p className="pt-preview-lead">
              This runs the project's code on your computer with your access, including what the
              agent changed.
            </p>
            {found && (
              <p className="pt-muted" style={{ margin: 0 }}>
                {found.from ? `Found in ${found.from}.` : `Found by ${agentName}.`}{" "}
                {found.isGuess && "It may not work, because the app has to listen on $PORT. "}
                Check it before you start. Starting saves it for this project.
              </p>
            )}
            {found?.note && (
              <p className="pt-preview-lead">
                {agentName}: {found.note}
              </p>
            )}
            {failure && (
              <p role="alert" className="pt-error pt-version-error">
                {`It failed the last time. ${failure}`}
              </p>
            )}
            <dl className="pt-preview-facts">
              {commands.prepare && (
                <>
                  <dt>Prepare</dt>
                  <dd>
                    <code>{commands.prepare}</code>
                  </dd>
                </>
              )}
              <dt>Start</dt>
              <dd>
                <code>{commands.start}</code>
              </dd>
              <dt>Folder</dt>
              <dd>
                <code>{folder}</code>
              </dd>
              {commands.copyFiles && (
                <>
                  <dt>Copies</dt>
                  <dd>
                    <code>{commands.copyFiles.join(", ")}</code>
                  </dd>
                </>
              )}
            </dl>
            {total > 0 && (
              <>
                <span className="pt-label">
                  {total} {total === 1 ? "changed file" : "changed files"}
                  {files.length < total && `, the first ${files.length} shown`}
                </span>
                <ul className="pt-preview-files">
                  {files.map((file) => (
                    <li key={file.path}>
                      <code>{file.path}</code>
                      <span className={file.runs ? "pt-preview-runs" : "pt-muted"}>
                        {file.runs ? `${file.status} · affects what runs` : file.status}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        ) : (
          <>
            <p className="pt-preview-lead">
              No command that starts this project was found. Enter it in Settings, then come back
              and click Preview again.
            </p>
            <dl className="pt-preview-facts">
              <dt>Project</dt>
              <dd>
                <code>{review.project}</code>
              </dd>
            </dl>
          </>
        )}
        {searchError && (
          <p role="alert" className="pt-error pt-version-error">
            {`${agentName} could not find it. ${searchError}`}
          </p>
        )}
      </div>
      <div className="pt-preview-foot">
        {search ? (
          <button type="button" className="pt-btn is-subtle" onClick={() => setSearch(null)}>
            Stop looking
          </button>
        ) : (
          agent && canChange && (
            <button
              type="button"
              className="pt-btn is-subtle"
              {...tip(
                `Ask ${agent.name}`,
                "It reads your project and suggests commands. It cannot change anything.",
              )}
              onClick={() => {
                setSearchError("");
                setSearch(newSearch());
              }}
            >
              {failure ? `Ask ${agent.name} to fix it` : `Ask ${agent.name}`}
            </button>
          )
        )}
        {id && canChange && !search && (
          <button type="button" className="pt-btn is-subtle" onClick={onOpenSettings}>
            Settings
          </button>
        )}
        {search ? null : id ? (
          <button
            type="button"
            className="pt-btn is-primary"
            onClick={(e) => {
              if (e.nativeEvent.isTrusted) onShow(commit, id);
            }}
          >
            {isRunning ? `Show ${title}` : "Start preview"}
          </button>
        ) : (
          <button type="button" className="pt-btn is-primary" onClick={onOpenSettings}>
            Set up in Settings
          </button>
        )}
      </div>
    </div>
  );
}

type Pictures = Readonly<Record<string, string>>;

/** Pictures of the project and every version next to each other. */
export function VersionOverview({
  chatId,
  copy,
  folder,
  preview,
  selected,
  onPick,
  onClose,
}: {
  chatId: string;
  copy: ProjectCopy;
  folder: string;
  /** This chat's preview. */
  preview: PreviewInfo | null;
  selected: string | null;
  /** Shows the version when the preview is running. */
  onPick: (commit: string | null) => void;
  onClose: () => void;
}) {
  const [pictures, setPictures] = useState<Pictures>({});
  const [message, setMessage] = useState("");
  const picturing = preview?.picturing;
  const done = picturing?.done;

  // Loads them again as each one is taken, and when versions come and go.
  useEffect(() => {
    let current = true;
    sendBg<Pictures>({ type: "get_version_pictures", folder, chatId }).then(
      (loaded) => {
        if (current) setPictures(loaded);
      },
      (err: unknown) => {
        if (current) setMessage(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      current = false;
    };
  }, [folder, chatId, copy.versions, done]);

  const takePictures = async () => {
    setMessage("");
    try {
      await sendBg({ type: "take_version_pictures", folder, chatId });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="pt-dock-panel" role="region" aria-label="Compare versions">
      <div className="pt-dock-panel-head">
        <span className="pt-dock-panel-title">Compare versions</span>
        <div className="pt-dock-panel-actions">
          <button
            type="button"
            className="pt-btn is-subtle"
            disabled={preview?.status !== "ready" || Boolean(picturing)}
            {...tip(
              "Take pictures",
              preview?.status === "ready"
                ? "Shows each version in the preview tab for a moment. Keep that tab in front."
                : "Start the preview first.",
            )}
            onClick={(e) => {
              if (e.nativeEvent.isTrusted) void takePictures();
            }}
          >
            <Camera size={13} />
            <span>{Object.keys(pictures).length > 0 ? "Retake pictures" : "Take pictures"}</span>
          </button>
          <button
            type="button"
            className="pt-icon-btn"
            aria-label="Close comparison"
            {...tip("Close", undefined, "Esc")}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      {(message || preview?.pictureNote) && (
        <p role="status" className="pt-notice pt-overview-note">
          {message || preview?.pictureNote}
        </p>
      )}
      <ul className="pt-overview">
        {[null, ...copy.versions.map((v) => v.commit)].map((commit) => {
          const version = copy.versions.find((v) => v.commit === commit);
          const picture = pictures[commit ?? "current"];
          const title = versionTitle(copy, commit);
          return (
            <li key={commit ?? "current"}>
              <button
                type="button"
                className={`pt-overview-card${commit === selected ? " is-active" : ""}`}
                aria-pressed={commit === selected}
                disabled={Boolean(picturing)}
                onClick={(e) => {
                  if (e.nativeEvent.isTrusted) onPick(commit);
                }}
              >
                {picture ? (
                  <img src={picture} alt={`Picture of ${title}`} />
                ) : (
                  <span className="pt-overview-empty">No picture yet</span>
                )}
                <strong>{title}</strong>
                <span className="pt-muted">
                  {version ? version.idea : "Your project folder as it is now"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
