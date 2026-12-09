export type FileTreeNode =
  | {
      kind: "folder";
      name: string;
      path: string;
      children: FileTreeNode[];
    }
  | {
      kind: "file";
      name: string;
      path: string;
    };

const VALID_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const RESERVED_SEGMENTS = new Set([".cue2code", ".git", ".DS_Store"]);

export function normalizeProjectPath(raw: string): string {
  if (typeof raw !== "string") {
    throw new Error("Project path must be a string.");
  }
  if (/[\u0000-\u001f]/.test(raw)) {
    throw new Error("Project path contains invalid control characters.");
  }
  const slashNormalized = raw.trim().replace(/\\/g, "/");
  const stripped = slashNormalized
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\/{2,}/g, "/");

  if (!stripped) {
    throw new Error("Project path cannot be empty.");
  }
  if (stripped.length > 180) {
    throw new Error("Project path is too long (max 180 characters).");
  }

  const segments = stripped.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error(
        "Relative segments '.' and '..' are not allowed in project paths.",
      );
    }
    if (RESERVED_SEGMENTS.has(seg)) {
      throw new Error(`Reserved segment "${seg}" is not allowed in project paths.`);
    }
    if (!VALID_SEGMENT_RE.test(seg)) {
      throw new Error(
        `Invalid path segment "${seg}". Use letters, numbers, '.', '_', or '-'.`,
      );
    }
  }
  return segments.join("/");
}

export function normalizeOptionalDirPath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!trimmed || trimmed === ".") return "";
  return normalizeProjectPath(trimmed);
}

export function parentFolderPath(projectPath: string): string {
  const trimmed = projectPath.trim().replace(/\/+$/, "");
  const slashIdx = trimmed.lastIndexOf("/");
  return slashIdx < 0 ? "" : trimmed.slice(0, slashIdx);
}

export function computeMovedPath(
  sourcePath: string,
  targetFolder: string,
  sourceIsFolder: boolean,
): string | null {
  try {
    const source = normalizeProjectPath(sourcePath);
    const target = targetFolder.trim() ? normalizeProjectPath(targetFolder) : "";
    const slashIdx = source.lastIndexOf("/");
    const name = slashIdx >= 0 ? source.slice(slashIdx + 1) : source;
    const nextPath = target ? `${target}/${name}` : name;
    if (nextPath === source) return null;
    if (
      sourceIsFolder &&
      (target === source || target.startsWith(`${source}/`))
    ) {
      return null;
    }
    return normalizeProjectPath(nextPath);
  } catch {
    return null;
  }
}

export function buildFileTree(
  files: Record<string, string>,
  folders: string[] = [],
): FileTreeNode[] {
  type FolderBucket = {
    name: string;
    path: string;
    folders: Map<string, FolderBucket>;
    files: Array<{ kind: "file"; name: string; path: string }>;
  };

  const root: FolderBucket = {
    name: "",
    path: "",
    folders: new Map(),
    files: [],
  };

  const ensureFolder = (folderPath: string): FolderBucket => {
    const parts = folderPath.split("/").filter(Boolean);
    let curr = root;
    let accum = "";
    for (const part of parts) {
      accum = accum ? `${accum}/${part}` : part;
      let next = curr.folders.get(part);
      if (!next) {
        next = { name: part, path: accum, folders: new Map(), files: [] };
        curr.folders.set(part, next);
      }
      curr = next;
    }
    return curr;
  };

  for (const folder of folders) {
    if (!folder) continue;
    ensureFolder(normalizeProjectPath(folder));
  }

  for (const rawPath of Object.keys(files)) {
    const norm = normalizeProjectPath(rawPath);
    const parts = norm.split("/");
    const fileName = parts.pop()!;
    const parent = parts.length > 0 ? ensureFolder(parts.join("/")) : root;
    parent.files.push({ kind: "file", name: fileName, path: norm });
  }

  const toNodes = (bucket: FolderBucket): FileTreeNode[] => {
    const folderNodes: FileTreeNode[] = [...bucket.folders.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((sub) => ({
        kind: "folder",
        name: sub.name,
        path: sub.path,
        children: toNodes(sub),
      }));
    const fileNodes: FileTreeNode[] = [...bucket.files].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    return [...folderNodes, ...fileNodes];
  };

  return toNodes(root);
}
