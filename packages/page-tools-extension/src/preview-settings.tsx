import { useCallback, useEffect, useRef, useState } from "react";
import { sendBg } from "./bg-client";
import { Field } from "./field";
import type { PreviewCommands, PreviewSuggestion } from "./project-copies";
import type { BgRequest } from "./protocol";
import { HelpTip } from "./tooltip";

type Fields = Record<
  "prepare" | "start" | "address" | "readyText" | "dataFolder" | "reset" | "copyFiles",
  string
> &
  Record<"reload" | "restart", boolean>;

const TEXT_FIELDS: {
  key: Exclude<keyof Fields, "reload" | "restart">;
  label: string;
  placeholder: string;
  help: string;
}[] = [
  {
    key: "start",
    label: "Start command",
    placeholder: "npm run dev -- --port {port}",
    help: "Starts your app for the preview. {port} becomes a free port, so it runs next to your own server.",
  },
  {
    key: "prepare",
    label: "Prepare command",
    placeholder: "npm install",
    help: "Runs before the first start, and again when a version changes the project's packages.",
  },
  {
    key: "address",
    label: "Ready address",
    placeholder: "http://localhost:{port}/",
    help: "The preview opens as soon as this address answers.",
  },
  {
    key: "readyText",
    label: "Ready text",
    placeholder: "Optional",
    help: "The answer must also contain this text. Use it when the server answers before it is really ready.",
  },
  {
    key: "dataFolder",
    label: "Data folder",
    placeholder: ".local/preview-data",
    help: "Where the preview keeps its data, starting at the project folder. Reset puts it back to how it was before the first start.",
  },
  {
    key: "reset",
    label: "Reset command",
    placeholder: "Optional",
    help: "Resets data that is not in a folder, such as a database server. Make sure it only touches the preview's data.",
  },
  {
    key: "copyFiles",
    label: "Files to copy",
    placeholder: ".env.local, .npmrc",
    help: "Files that Git ignores but your app needs, such as web/.env.local. Paths start at the project folder. Separate them with commas. The agent can read them in its copy.",
  },
];

const SWITCHES = [
  {
    key: "reload",
    label: "Reload the page after switching",
    help: "Turn this on when your server does not update an open page by itself after files change.",
  },
  {
    key: "restart",
    label: "Restart the server after switching",
    help: "Turn this on when your server reads your files only when it starts. Otherwise every version looks like the first one. It also reloads the page.",
  },
] as const;

function toFields(commands: PreviewCommands | undefined): Fields {
  return {
    prepare: commands?.prepare ?? "",
    start: commands?.start ?? "",
    address: commands?.address ?? "",
    readyText: commands?.readyText ?? "",
    dataFolder: commands?.dataFolder ?? "",
    reset: commands?.reset ?? "",
    copyFiles: commands?.copyFiles?.join(", ") ?? "",
    reload: commands?.reload ?? false,
    restart: commands?.restart ?? false,
  };
}

function toCommands({ copyFiles, reload, restart, start, ...rest }: Fields): PreviewCommands {
  const files = copyFiles
    .split(",")
    .map((file) => file.trim())
    .filter(Boolean);
  const filled = Object.entries(rest).filter(([, value]) => value.trim());
  return {
    start: start.trim(),
    ...Object.fromEntries(filled.map(([key, value]) => [key, value.trim()])),
    ...(files.length > 0 ? { copyFiles: files } : {}),
    ...(reload ? { reload } : {}),
    ...(restart ? { restart } : {}),
  };
}

function suggestionNote(suggestion: PreviewSuggestion | null): string {
  if (!suggestion) {
    return "No dev or start script was found in this project's web folder. Enter the command you use to start your app. It has to listen on {port} or $PORT, so it can run next to your own server.";
  }
  const { from, start } = suggestion;
  const port = start.includes("{port}")
    ? ""
    : " The app has to listen on $PORT, so it can run next to your own server.";
  return `Suggested from ${from} and not saved yet. Check the commands, then click Save.${port}`;
}

function ProjectForm({
  project,
  saved,
  isTarget,
  onSave,
}: {
  project: string;
  saved: PreviewCommands | undefined;
  /** The user came here from a page to set up this project. */
  isTarget: boolean;
  onSave: (commands: PreviewCommands | null) => Promise<void>;
}) {
  const [fields, setFields] = useState(() => toFields(saved));
  const [status, setStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [isOpen, setIsOpen] = useState(isTarget);
  const formRef = useRef<HTMLDetailsElement>(null);
  const isSetUp = saved !== undefined;

  useEffect(() => {
    if (!isTarget) return;
    formRef.current?.scrollIntoView({ block: "center" });
    formRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [isTarget]);

  useEffect(() => {
    if (!isOpen || isSetUp) return;
    let isGone = false;
    sendBg<PreviewSuggestion | null>({ type: "suggest_preview_commands", project })
      .then((suggestion) => {
        if (isGone) return;
        setNote(suggestionNote(suggestion));
        const { start = "", prepare = "" } = suggestion ?? {};
        // What the user already typed stays.
        setFields((now) =>
          Object.values(now).some(Boolean) ? now : { ...now, start, prepare },
        );
      })
      .catch(() => {
        // Without the native host there is no suggestion, and the page says that it is missing.
      });
    return () => {
      isGone = true;
    };
  }, [isOpen, isSetUp, project]);

  const save = async (commands: PreviewCommands | null) => {
    try {
      await onSave(commands);
      if (!commands) setFields(toFields(undefined));
      setNote("");
      setStatus({
        kind: "ok",
        text: commands ? "Saved. Go back to your page and click Preview." : "Removed.",
      });
    } catch (err) {
      setStatus({ kind: "err", text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <details
      ref={formRef}
      className="project"
      open={isOpen}
      onToggle={(e) => setIsOpen(e.currentTarget.open)}
    >
      <summary>
        <code>{project}</code>
        <span className="muted">{saved ? "Set up" : "Not set up"}</span>
      </summary>
      {note && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
      <div className="grid">
        {TEXT_FIELDS.map(({ key, label, placeholder, help }) => (
          <Field key={key} label={label} help={help}>
            {(id) => (
              <input
                id={id}
                type="text"
                className="input mono"
                spellCheck={false}
                placeholder={placeholder}
                value={fields[key]}
                onChange={(e) => {
                  setFields({ ...fields, [key]: e.currentTarget.value });
                  setStatus(null);
                }}
              />
            )}
          </Field>
        ))}
      </div>
      {SWITCHES.map(({ key, label, help }) => (
        <div key={key} className="row muted">
          <label className="row">
            <input
              type="checkbox"
              checked={fields[key]}
              onChange={(e) => setFields({ ...fields, [key]: e.currentTarget.checked })}
            />
            {label}
          </label>
          <HelpTip name={label} detail={help} />
        </div>
      ))}
      <div className="row">
        <button
          type="button"
          className="btn primary"
          onClick={() => void save(toCommands(fields))}
        >
          Save
        </button>
        {saved && (
          <button type="button" className="btn danger" onClick={() => void save(null)}>
            Remove
          </button>
        )}
        {status && <span className={status.kind}>{status.text}</span>}
      </div>
    </details>
  );
}

/** Commands that run a project's preview. Pages can only offer ones that the worker found. */
export function PreviewSettingsCard({ projects }: { projects: readonly string[] }) {
  const [target] = useState(() => new URLSearchParams(location.hash.slice(1)).get("preview"));
  /** `null` until loaded. */
  const [saved, setSaved] = useState<Record<string, PreviewCommands> | null>(null);

  const run = useCallback(async (req: BgRequest) => {
    setSaved(await sendBg<Record<string, PreviewCommands>>(req));
  }, []);

  useEffect(() => {
    run({ type: "get_preview_commands" }).catch(() => {
      // The page already says when the extension cannot be reached.
    });
  }, [run]);

  const all = [...new Set([...projects, ...Object.keys(saved ?? {})])].sort();
  return (
    <section className="card">
      <h2>Previews</h2>
      <p className="muted">
        A chat that works in a separate copy can show its versions in a second server. These
        commands run in a preview copy next to your project, after you click Preview. They start in
        the site's web folder, which you see when you click the folder in the message box. Use{" "}
        <code>{"{port}"}</code> or <code>$PORT</code> for the port. Leaving the data folder and
        reset command empty means data carries over between versions.
      </p>
      {saved && all.length === 0 && (
        <p className="muted">Add a project folder above first.</p>
      )}
      {saved &&
        all.map((project) => (
          <ProjectForm
            key={project}
            project={project}
            saved={saved[project]}
            isTarget={project === target}
            onSave={(commands) => run({ type: "save_preview_commands", project, commands })}
          />
        ))}
    </section>
  );
}
