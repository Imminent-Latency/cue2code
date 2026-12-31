import { HelpTip } from "./tooltip";
import type { WebFolderInfo } from "./web-folder";

const AUTOMATIC = "automatic";
const PROJECT_FOLDER = "Project folder";

function describe({ web, chosen, running, folders, elsewhere, kept }: WebFolderInfo): string {
  const name = web || "the project folder";
  if (elsewhere) {
    return `This site's server runs from another project: ${elsewhere}${
      kept ? "" : ". Choose which project agents may change. Nothing is sent before that."
    }`;
  }
  if (chosen) {
    return running !== undefined && running !== web
      ? `You picked this one. The server runs from ${running || "the project folder"} right now.`
      : "You picked this one.";
  }
  if (running !== undefined) return `Found: this site's server runs from ${name}.`;
  if (web) return `Found: ${web}. The server is not running from this project right now.`;
  return folders.length > 1
    ? "Several folders can start a server. Pick the one this site runs from."
    : "No other folder was found, so the project folder is used.";
}

/** Shows and changes the folder inside the project that the site runs from. */
export function WebFolderRow({
  info,
  error,
  disabled,
  projectName,
  onChoose,
  onUseProject,
  onKeepProject,
}: {
  info: WebFolderInfo;
  error: string;
  disabled: boolean;
  /** Null finds it automatically. */
  onChoose: (web: string | null) => void;
  onUseProject: (folder: string) => void;
  projectName: string;
  /** The site's folder is right, although the server runs from this other project. */
  onKeepProject: (elsewhere: string) => void;
}) {
  const { web, chosen, folders, elsewhere, kept } = info;
  const options = [...new Set(["", ...folders, web])].sort();
  return (
    <div className="pt-web-folder">
      <div className="pt-web-folder-head">
        <label htmlFor="pt-web-folder">Web folder</label>
        <HelpTip
          name="Web folder"
          detail="The part of the project that this site runs from. Previews start there, and the agent is told that the page's source files are there. The agent can still change the whole project."
        />
        <select
          id="pt-web-folder"
          className="pt-select"
          value={chosen ? `/${web}` : AUTOMATIC}
          disabled={disabled}
          onChange={(e) => {
            const { value } = e.currentTarget;
            onChoose(value === AUTOMATIC ? null : value.slice(1));
          }}
        >
          <option value={AUTOMATIC}>
            {chosen ? "Automatic" : `Automatic: ${web || PROJECT_FOLDER.toLowerCase()}`}
          </option>
          {options.map((folder) => (
            <option key={folder} value={`/${folder}`}>
              {folder || PROJECT_FOLDER}
            </option>
          ))}
        </select>
      </div>
      <span className={`pt-agent-workspace-status${error || elsewhere ? " is-err" : ""}`} role="status">
        {error || describe(info)}
      </span>
      {elsewhere && (
        <div className="pt-web-folder-actions">
          <button
            type="button"
            className="pt-btn"
            disabled={disabled}
            onClick={() => onUseProject(elsewhere)}
          >
            Use that project
          </button>
          {!kept && (
            <button
              type="button"
              className="pt-btn is-subtle"
              disabled={disabled}
              onClick={() => onKeepProject(elsewhere)}
            >
              Keep {projectName}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
