/** A state of a chat's separate copy, saved after a message that changed files. */
export type CopyVersion = {
  commit: string;
  /** The version it was made from. Null is the project as it was when the chat started. */
  parent: string | null;
  /** A, B, C for new directions, then C2, C3 for versions made from C. */
  label: string;
  files: number;
  at: number;
  /** What the agent called it, when it made several versions of one request. */
  name?: string;
  /** The agent's one-line idea, or the message that led to this version. */
  idea?: string;
  /** Shared by the versions that were made for one request. */
  series?: string;
};

/** A chat's own Git worktree. The project folder stays as it is until a version is applied. */
export type ProjectCopy = {
  /** The project's repository. */
  root: string;
  path: string;
  /** The project folder inside the copy, where the agent works. */
  cwd: string;
  branch: string;
  /** The project as it was when the chat started. */
  base: string;
  versions: CopyVersion[];
  /** The commit whose files the copy holds. */
  at: string;
  /** The commit the agent's session last saw, so it is told when the files changed since. */
  agentAt?: string;
  /** The version applied last. The project can have changed since, so it is only a hint. */
  applied?: string;
  /** Set while a version is applied. Left behind when Chrome stops the worker meanwhile. */
  applying?: string;
};

export type ChangedFile = {
  path: string;
  status: "added" | "changed" | "deleted";
  /** Can decide what the preview runs, such as `package.json` or a script. */
  runs?: boolean;
};

/** How to run a project's preview. Set in Settings, or found and then started by the user. */
export type PreviewCommands = {
  /** The site's web folder, where the commands run. Added when they are used, never saved. */
  folder?: string;
  /** Runs before the first start and when the locked packages change. */
  prepare?: string;
  start: string;
  /** Loopback address with `{port}` that answers once the preview is ready. */
  address?: string;
  readyText?: string;
  /** Inside the project. Resetting puts it back to how it was before the first start. */
  dataFolder?: string;
  reset?: string;
  copyFiles?: string[];
  /** For servers that do not update an open page themselves. */
  reload?: boolean;
  /** For servers that read the project's files only when they start. */
  restart?: boolean;
};

/** Commands read from the project's files. Nothing runs them before the user saw them. */
export type PreviewSuggestion = Pick<PreviewCommands, "start" | "prepare"> & {
  /** The `package.json` they come from, relative to the project folder. */
  from: string;
  /** Nothing shows whether the server uses the preview's port. */
  isGuess?: boolean;
};

/** Commands that are not saved. Starting the preview with them saves them. */
export type FoundCommands = {
  commands: PreviewCommands;
  /** The file they were read from. Missing when an agent found them. */
  from?: string;
  isGuess?: boolean;
  /** What the agent said about them, such as what will not work. */
  note?: string;
};

export type PreviewInfo = {
  chatId: string;
  status: "preparing" | "starting" | "ready" | "failed";
  /** The version in the preview. Null is the project folder as it was when chosen. */
  shown: string | null;
  origin?: string;
  message?: string;
  /** Set while every version is shown for a moment to take its picture. `back` is next. */
  picturing?: { done: number; total: number; back: string | null };
  /** What the last pictures lack and why. The page that asked was reloaded for them. */
  pictureNote?: string;
  /** Another version was used on the same data since the last reset. */
  dataCarriedOver: boolean;
  canReset: boolean;
};

/** What a preview is about to run. Confirming it by `id` starts exactly this. */
export type VersionReview = {
  /** Missing while no commands are known. */
  id?: string;
  commands?: PreviewCommands;
  /** Set when the commands were found and are not saved yet. */
  found?: Omit<FoundCommands, "commands">;
  /** Why the preview failed the last time these commands ran. */
  failure?: string;
  project: string;
  /** Where the commands run. */
  folder: string;
  /** Compared with what the project folder has now. */
  files: ChangedFile[];
  total: number;
};

/** `candidates` are versions the project may already contain, most likely first. */
type Comparison = { folder: string; base: string; to: string; candidates: string[] };

/** Where a site can run from inside its project, relative to the project folder. */
export type WebFolders = {
  /** Folders with a `package.json` that can start a server. */
  folders: string[];
  /** Where the server on the site's port runs. */
  running?: string;
  /** The project that server runs from, when it is not this one. */
  elsewhere?: string;
};

/** Requests to the native host about a project, with their results. */
export type ProjectOps = {
  create: [
    { folder: string; id: string; name: string },
    Pick<ProjectCopy, "root" | "path" | "cwd" | "branch" | "base">,
  ];
  check: [{ folder: string; copy: ProjectCopy }, { cwd: string }];
  /** `ignored` are new files that Git ignores, so no version holds them. */
  save: [
    { folder: string; copy: ProjectCopy; since: string },
    { commit: string; files: number; ignored: string[] } | null,
  ];
  /** `kept` is a commit with work from the copy that was in no version. */
  goTo: [{ folder: string; copy: ProjectCopy; commit: string }, { kept?: string }];
  files: [Comparison & { commands?: PreviewCommands }, { files: ChangedFile[]; total: number }];
  apply: [Comparison, { ok: true; files: number } | { ok: false; clashes: string[] }];
  remove: [
    { folder: string; copy: ProjectCopy },
    { removed: boolean; ignored: string[] },
  ];
  show: [
    { folder: string; commit?: string; commands: PreviewCommands },
    { commit: string; cwd: string; needsPrepare: boolean },
  ];
  /** The project of the server on a port or of a page's own folder, or why there is none. */
  findProject: [
    { port: number } | { folder: string },
    { project: string } | { problem: string; suggestion?: string },
  ];
  webFolders: [{ folder: string; port?: number; web?: string }, WebFolders];
  suggestPreview: [{ folder: string; web?: string }, PreviewSuggestion | null];
  /** How the server on a port was started, innermost command first. */
  serverCommands: [{ port: number }, { commands: string[] }];
  prepare: [{ folder: string; commands: PreviewCommands }, object];
  launch: [
    { folder: string; commands: PreviewCommands; port?: number },
    { origin: string; port: number },
  ];
  stop: [{ folder: string }, object];
  reset: [{ folder: string; commands: PreviewCommands }, object];
};

export type ProjectHost = <Op extends keyof ProjectOps>(
  op: Op,
  input: ProjectOps[Op][0],
) => Promise<ProjectOps[Op][1]>;

/** A, B … Z, AA. */
function letters(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : letters(Math.floor(index / 26) - 1) + letter;
}

function lettersIndex(label: string): number {
  return [...label].reduce((sum, c) => sum * 26 + c.charCodeAt(0) - 64, 0) - 1;
}

/** The label of a new version: the next letter, or the next number of the version it follows. */
export function nextLabel(versions: readonly CopyVersion[], parent: string | null): string {
  const parts = versions.map(({ commit, label }) => {
    const [, direction = "A", number = "1"] = /^([A-Z]+)(\d*)$/.exec(label) ?? [];
    return { commit, direction, number: Number(number || 1) };
  });
  const from = parts.find((v) => v.commit === parent);
  if (from) {
    const same = parts.filter((v) => v.direction === from.direction);
    return `${from.direction}${Math.max(...same.map((v) => v.number)) + 1}`;
  }
  return letters(Math.max(-1, ...parts.map((v) => lettersIndex(v.direction))) + 1);
}

/**
 * What is selected until the user picks: the newest version, but the first of several made for
 * one request. The others arrive while the user may already look at that one.
 */
export function defaultVersion(versions: readonly CopyVersion[]): CopyVersion | undefined {
  const newest = versions.at(-1);
  if (!newest?.series) return newest;
  return versions.find((v) => v.series === newest.series);
}

/** A version and everything made from it. */
export function withDescendants(versions: readonly CopyVersion[], commit: string): Set<string> {
  const found = new Set([commit]);
  // A version always comes after the one it was made from.
  for (const version of versions) {
    if (version.parent && found.has(version.parent)) found.add(version.commit);
  }
  return found;
}

export function comparison(folder: string, copy: ProjectCopy, to: string): Comparison {
  // Only versions the user applied. The project can have the same change by other means.
  const { base, applying, applied } = copy;
  return { folder, base, to, candidates: [applying, applied].flatMap((commit) => commit ?? []) };
}

/** The project's preview copy, which the native host names the same way. */
function previewRoot(copy: ProjectCopy): string {
  const home = copy.path.slice(0, copy.path.lastIndexOf("/"));
  const inside = copy.cwd.slice(copy.path.length).split("/").filter(Boolean);
  return `${home}/${["preview", ...inside].join(".")}`;
}

/** Where the preview's commands run. */
export function previewFolder(copy: ProjectCopy, web = ""): string {
  return `${previewRoot(copy)}${copy.cwd.slice(copy.path.length)}${web && `/${web}`}`;
}

/** Turns paths into the project or its preview into paths in the chat's copy. */
export function pointAtCopy(prompt: string, copy: ProjectCopy): string {
  const escaped = [previewRoot(copy), copy.root].map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // The copy's own path starts with the project's, so a longer folder name must not match.
  return prompt.replace(new RegExp(`(?:${escaped.join("|")})(?![\\w.-])`, "g"), () => copy.path);
}

/** Checks commands before they are saved. Returns what is wrong, or null. */
export function previewCommandsProblem(commands: PreviewCommands): string | null {
  if (!commands.start.trim()) return "Enter the command that starts the preview.";
  if (commands.address) {
    if (!commands.address.includes("{port}")) return "The address must contain {port}.";
    const url = URL.parse(commands.address.replaceAll("{port}", "4000"));
    const isLocal = url && /^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)$/.test(url.hostname);
    if (url?.protocol !== "http:" || !isLocal) {
      return "The address must be on this computer, such as http://localhost:{port}/.";
    }
  }
  for (const file of [commands.dataFolder, ...(commands.copyFiles ?? [])]) {
    if (file && (file.startsWith("/") || file.split("/").includes(".."))) {
      return `${file} must be a path inside the project.`;
    }
  }
  return null;
}
