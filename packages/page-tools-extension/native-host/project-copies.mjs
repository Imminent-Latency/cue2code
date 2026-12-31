import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, existsSync, realpathSync } from "node:fs";
import {
  copyFile,
  cp,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { validateWorkspaceDir } from "./acp-manager.mjs";

const run = promisify(execFile);
const SAFE_GIT = [
  "core.hooksPath=/dev/null",
  "core.fsmonitor=false",
  "core.ignoreStat=false",
  "core.sparseCheckout=false",
  "core.ignoreCase=false",
  "submodule.recurse=false",
  "maintenance.auto=false",
  "gc.auto=0",
].flatMap((setting) => ["-c", setting]);
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "-z"];
const OUTPUT_FOLDERS = [
  "node_modules", ".next", "dist", "build", ".venv", "target", ".turbo", ".cache",
  "coverage", ".nuxt", ".output", ".parcel-cache", ".vite", "__pycache__", ".gradle",
];
const BRANCH_PREFIX = "page-tools/";
/** Holds the originals next to the project's files while a version is applied. */
const SCRATCH_PREFIX = ".page-tools-";
/** No operation takes this long, so an older journal is not from a host that still works. */
const APPLY_LIMIT_MS = 10 * 60_000;
const BUSY_ELSEWHERE =
  "Another browser is applying a version to this project. Try again in a moment.";
const MAX_LISTED_FILES = 300;
const LOCK_FILES = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];
/** Files that decide what a preview runs before any page is opened. */
const RUNS_CODE_RE =
  /(^|\/)(package\.json|[^/]*lock[^/]*\.(json|ya?ml)|(yarn|bun)\.lockb?|\.npmrc|\.env[^/]*|Makefile|Dockerfile|[^/]*compose[^/]*\.ya?ml|[^/]+\.config\.[^/]+|[^/]+\.(sh|bash|zsh))$|(^|\/)(scripts|tools|bin|\.husky|migrations?)\//i;
const SCRIPT_RUNNERS = new Set([
  "node", "tsx", "ts-node", "bun", "deno",
  "python", "python3", "ruby", "perl", "php",
  "sh", "bash", "zsh", "dash", "pwsh",
]);
const EXTENSIONLESS_SUFFIXES = [".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"];

function tokenizeCommand(command) {
  const tokens = [];
  let current = "";
  let quote = "";
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < command.length) {
        current += command[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = "";
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else if ("&|;<>()".includes(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      const next = command[i + 1];
      if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
        tokens.push(ch + next);
        i += 1;
      } else {
        tokens.push(ch);
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

/** Matches repo-relative files referenced in preview start, prepare, or reset commands. */
function commandScriptMatcher(commands, prefix = "") {
  if (!commands) return null;
  const rawBase = path.posix.normalize(path.posix.join(prefix || "", commands.folder || ""));
  const baseDir = rawBase === "." ? "" : rawBase.replace(/\/+$/, "");
  const exact = new Set();
  const stems = new Set();
  const addCandidate = (token) => {
    if (
      !token ||
      token.startsWith("-") ||
      token.startsWith("/") ||
      token.includes("{port}") ||
      token.startsWith("$") ||
      /^[a-z][a-z0-9+.-]*:\/\//i.test(token) ||
      /^[A-Za-z_]\w*=/.test(token)
    ) {
      return;
    }
    const clean = token.replace(/\\/g, "/");
    const resolved = path.posix.normalize(baseDir ? `${baseDir}/${clean}` : clean);
    if (!resolved || resolved === "." || resolved === ".." || resolved.startsWith("../")) return;
    exact.add(resolved);
    if (!/\.[\w-]{1,10}$/.test(path.posix.basename(resolved))) {
      stems.add(resolved);
    }
  };
  for (const field of [commands.start, commands.prepare, commands.reset]) {
    if (typeof field !== "string" || !field.trim()) continue;
    let runnerPending = false;
    let atCommandStart = true;
    for (const token of tokenizeCommand(field)) {
      if (token === "&&" || token === "||" || token === ";" || token === "|" || token === "&" || token === "(" || token === ")") {
        runnerPending = false;
        atCommandStart = true;
        continue;
      }
      if (token === "<" || token === ">") continue;
      if (/^[A-Za-z_]\w*=/.test(token) && atCommandStart) continue;
      if (atCommandStart) {
        const base = path.posix.basename(token).toLowerCase();
        runnerPending = SCRIPT_RUNNERS.has(base);
        atCommandStart = false;
        if (token.includes("/") || /\.[\w-]{1,10}$/.test(base)) addCandidate(token);
        continue;
      }
      if (token.startsWith("-")) continue;
      if (runnerPending) {
        addCandidate(token);
        runnerPending = false;
        continue;
      }
      if (token.includes("/") || /\.[\w-]{1,10}$/.test(path.posix.basename(token))) {
        addCandidate(token);
      }
    }
  }
  if (!exact.size && !stems.size) return null;
  return (filePath) => {
    if (exact.has(filePath)) return true;
    for (const stem of stems) {
      for (const ext of EXTENSIONLESS_SUFFIXES) {
        if (filePath === `${stem}${ext}` || filePath === `${stem}/index${ext}`) return true;
      }
    }
    return false;
  };
}

const isCommit = (value) => typeof value === "string" && /^[0-9a-f]{40,64}$/.test(value);

function assertCommit(value) {
  if (!isCommit(value)) throw new Error("That version is not valid.");
}

/** A path from Settings that must stay inside the folder it belongs to. */
export function insideFolder(folder, relative) {
  const value = String(relative ?? "").trim();
  const target = path.resolve(folder, value);
  const rel = path.relative(folder, target);
  if (!value || path.isAbsolute(value) || !rel || rel.startsWith("..") ||
      rel.toLowerCase().split(path.sep).includes(".git")) {
    throw new Error(`"${value}" must be a path inside the project.`);
  }
  return target;
}

export function checkDeadline(deadline) {
  if (deadline <= Date.now()) throw new Error("This took too long, so nothing was done.");
}

async function entry(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
}

/** Changes with every save: an editor writes the file again or puts another in its place. */
async function fingerprint(file) {
  const { ino, size, mtimeNs } = await lstat(file, { bigint: true });
  return `${ino}:${size}:${mtimeNs}`;
}

/** Whether this is still the file that Apply wrote, as its journal describes it. */
async function isWritten(file, { written, link: target }) {
  const info = await entry(file);
  if (!info) return false;
  return info.isSymbolicLink()
    ? target !== undefined && (await readlink(file)) === target
    : written !== undefined && (await fingerprint(file)) === written;
}

/** Moves a file, but never over another one as rename would. False when one is there. */
async function putBack(from, dest) {
  const target = (await lstat(from)).isSymbolicLink() ? await readlink(from) : undefined;
  try {
    if (target !== undefined) await symlink(target, dest);
    else await link(from, dest);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    // An earlier attempt can have been killed before it removed the other name.
    const written = target === undefined ? await fingerprint(from) : undefined;
    if (!(await isWritten(dest, { written, link: target }))) return false;
  }
  await rm(from);
  return true;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Check existing components, including links whose final target does not exist. */
export async function contained(root, target, label, noLinks = false) {
  const relative = path.relative(root, target);
  const outside = (rel) => rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  const fail = () => {
    throw new Error(`"${target}" is a link or path that leaves the ${label}.`);
  };
  if (outside(relative)) fail();
  let parent = root;
  for (const name of relative.split(path.sep)) {
    parent = path.join(parent, name);
    const info = await entry(parent);
    if (!info) break;
    if (info.isSymbolicLink()) {
      if (noLinks || outside(path.relative(root, await realpath(parent).catch(fail)))) fail();
    }
  }
  return target;
}

function nestedRepository(file) {
  return new Error(`"${file}" is a nested Git repository or a changed submodule. Save it separately first.`);
}

function pathsInput(files) {
  return files.length ? `${files.join("\0")}\0` : "";
}

/** Separate Git worktrees. Only Apply writes project files, never the branch or index. */
export class ProjectCopies {
  #queues = new Map();
  #gitVersion;
  #closed = false;

  constructor({ config = {} } = {}) {
    this.config = config;
  }

  async git(cwd, args, env = {}, input) {
    // Variables of a surrounding Git command would point these at another repository.
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
    );
    try {
      const result = run(
        "git",
        [...SAFE_GIT, ...args],
        {
          cwd,
          maxBuffer: 256 * 1024 * 1024,
          env: {
            ...clean,
            ...(this.config.envPath ? { PATH: this.config.envPath } : {}),
            LC_ALL: "C",
            GIT_TERMINAL_PROMPT: "0",
            GIT_NO_LAZY_FETCH: "1",
            GIT_OPTIONAL_LOCKS: "0",
            GIT_AUTHOR_NAME: "Page tools",
            GIT_AUTHOR_EMAIL: "page-tools@localhost",
            GIT_COMMITTER_NAME: "Page tools",
            GIT_COMMITTER_EMAIL: "page-tools@localhost",
            ...env,
          },
        },
      );
      if (input !== undefined) result.child.stdin.end(input);
      return (await result).stdout;
    } catch (err) {
      const stderr = String(err?.stderr ?? "").trim();
      throw Object.assign(new Error(`Git: ${stderr || err?.message || "command failed"}`), {
        stderr,
        code: err.code,
        stdout: err.stdout,
      });
    }
  }

  async line(cwd, args, env) {
    return (await this.git(cwd, args, env)).trim();
  }

  /** One at a time per repository, because Git locks its index and worktree list. */
  async exclusive(root, operation, deadline) {
    const next = (this.#queues.get(root) ?? Promise.resolve()).then(() => {
      if (this.#closed) throw new Error("The browser closed, so nothing was done.");
      checkDeadline(deadline);
      return operation();
    });
    const tail = next.catch(() => {});
    this.#queues.set(root, tail);
    try {
      return await next;
    } finally {
      if (this.#queues.get(root) === tail) this.#queues.delete(root);
    }
  }

  /** Lets what is running finish, such as an Apply that has moved files, and starts nothing else. */
  async close() {
    this.#closed = true;
    await Promise.all(this.#queues.values());
  }

  approve(folder) {
    const check = validateWorkspaceDir(folder, this.config);
    if (!check.ok) throw new Error(check.error);
    return check.resolvedCwd;
  }

  /** The repository of a project folder, which can be a folder inside it. */
  async project(folder) {
    const cwd = this.approve(folder);
    let dirs;
    try {
      dirs = await this.line(cwd, [
        "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--git-dir",
      ]);
    } catch {
      throw new Error("A separate copy needs a Git repository. This folder is not in one.");
    }
    const [root, common] = dirs.split("\n").map((dir) => this.approve(dir));
    this.#gitVersion ??= await this.line(root, ["--version"]);
    const version = this.#gitVersion.match(/(\d+)\.(\d+)/);
    if (!version || +version[1] < 2 || (+version[1] === 2 && +version[2] < 40)) {
      throw new Error("Separate copies need Git 2.40 or later.");
    }
    return {
      cwd,
      root,
      common,
      prefix: path.relative(root, cwd),
      home: path.join(path.dirname(root), `${path.basename(root)}.page-tools`),
    };
  }

  /** Checked before anything is written there. */
  assertHomeApproved({ root, home }) {
    const parent = path.dirname(root);
    if (!validateWorkspaceDir(parent, this.config).ok) {
      throw new Error(
        `Copies are made next to the project, and ${parent} is not an approved folder. Install the host again with --allow-root ${parent}.`,
      );
    }
    if (existsSync(home) && realpathSync(home) !== home) {
      throw new Error(`${home} is a link to another folder, so it cannot hold copies.`);
    }
  }

  async worktrees(root) {
    const out = await this.git(root, ["worktree", "list", "--porcelain", "-z"]);
    return out
      .split("\0\0")
      .filter(Boolean)
      .map((block) => {
        const fields = Object.fromEntries(
          block.split("\0").map((entry) => {
            const space = entry.indexOf(" ");
            return space < 0 ? [entry, true] : [entry.slice(0, space), entry.slice(space + 1)];
          }),
        );
        return { path: fields.worktree, branch: fields.branch };
      });
  }

  /** Makes sure Git still treats this folder as the worktree the extension created. */
  async assertWorktree(project, dir, branch) {
    if (typeof dir !== "string" || path.dirname(dir) !== project.home) {
      throw new Error("That copy was not made by this extension.");
    }
    const entry = (await this.worktrees(project.root)).find((w) => w.path === dir);
    if (!entry || !existsSync(path.join(dir, ".git"))) {
      throw new Error(`The project copy at ${dir} is gone. Start a new chat.`);
    }
    this.assertHomeApproved(project);
    const worktree = await this.project(dir);
    if (worktree.root !== dir || worktree.common !== project.common) {
      throw new Error(`The project copy at ${dir} is no longer a Git worktree.`);
    }
    if (branch !== undefined && entry.branch !== `refs/heads/${branch}`) {
      throw new Error(
        `The project copy at ${dir} is on another Git branch. Switch it back to ${branch} to continue.`,
      );
    }
  }

  async withCopy({ folder, copy, deadline }, operation) {
    const project = await this.project(folder);
    return this.exclusive(project.root, async () => {
      if (typeof copy?.path !== "string" || copy.branch !== BRANCH_PREFIX + path.basename(copy.path)) {
        throw new Error("That copy was not made by this extension.");
      }
      await this.assertWorktree(project, copy.path, copy.branch);
      return operation(project, copy, `refs/page-tools/${path.basename(copy.path)}/`);
    }, deadline);
  }

  /** A global filter (for example Git LFS) is the user's choice. A local command isn't. */
  async checkDrivers(root, env = {}, files) {
    const config = (await this.git(root, ["config", "--show-scope", "--name-only", "-z", "--list"])).split("\0");
    const filters = new Set();
    for (let i = 0; i + 1 < config.length; i += 2) {
      if (config[i] !== "local" && config[i] !== "worktree") continue;
      const key = config[i + 1];
      const filter = /^filter\.(.+)\.(clean|smudge|process)$/.exec(key);
      if (filter) filters.add(filter[1]);
      if (/^merge\..+\.driver$/.test(key)) {
        throw new Error(`Git is set to run a local merge driver (${key}). Remove it before using copies.`);
      }
    }
    if (!filters.size) return;
    const input = files ? pathsInput(files) : await this.git(root, ["ls-files", "-z"], env);
    const attrs = (await this.git(root, [
      "check-attr", ...(files ? [] : ["--cached"]), "-z", "--stdin", "filter",
    ], env, input)).split("\0");
    for (let i = 0; i + 2 < attrs.length; i += 3) {
      if (filters.has(attrs[i + 2])) {
        throw new Error(`"${attrs[i]}" uses a local Git filter (${attrs[i + 2]}). Remove it before using copies.`);
      }
    }
  }

  async withIndex(root, tree, operation) {
    const scratch = await mkdtemp(path.join(tmpdir(), "page-tools-"));
    const env = { GIT_INDEX_FILE: path.join(scratch, "index") };
    try {
      if (tree) {
        await this.git(root, ["read-tree", tree], env);
        await this.checkDrivers(root, env);
      }
      return await operation(env);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  async checkSubmodule(root, file) {
    const dir = path.join(root, file);
    if (!existsSync(path.join(dir, ".git"))) {
      if (await entry(dir) && (await readdir(dir)).length) throw nestedRepository(file);
      return;
    }
    const project = await this.project(dir);
    if (project.root !== dir) throw nestedRepository(file);
    const files = await this.git(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
    await this.checkDrivers(dir, {}, files.split("\0").filter(Boolean));
    if (await this.git(dir, ["status", "--porcelain", "-uall", "--ignore-submodules=none"])) {
      throw nestedRepository(file);
    }
  }

  async stage(root, env) {
    const entries = await this.git(root, [
      "ls-files", "-z", "-v", "--stage", "--others", "--exclude-standard",
    ], env);
    const files = [];
    const assumed = [];
    const skipped = [];
    const newNames = new Map();
    const renamed = [];
    for (const row of entries.split("\0")) {
      if (!row) continue;
      const other = row.startsWith("? ");
      const file = row.slice(other ? 2 : row.indexOf("\t") + 1);
      files.push(file);
      if (other) {
        if (file.endsWith("/")) throw nestedRepository(file.slice(0, -1));
        newNames.set(file.toLowerCase(), file);
        continue;
      }
      if (row.startsWith("160000 ", 2)) await this.checkSubmodule(root, file);
      if (/[a-zS]/.test(row[0]) && await entry(path.join(root, file))) {
        if (row[0] === row[0].toLowerCase()) assumed.push(file);
        if (row[0].toUpperCase() === "S") skipped.push(file);
      }
      // On a case-insensitive disk, Git sees both spellings until the old one is removed.
      if (!newNames.size) continue;
      const spelling = newNames.get(file.toLowerCase());
      if (spelling && spelling !== file) {
        const old = await entry(path.join(root, file));
        const current = await entry(path.join(root, spelling));
        if (old && old.ino === current?.ino && old.dev === current.dev) renamed.push(file);
      }
    }
    await this.checkDrivers(root, env, files);
    for (const [flag, names] of [
      ["--no-assume-unchanged", assumed],
      ["--no-skip-worktree", skipped],
      ["--force-remove", renamed],
    ]) {
      if (names.length) await this.git(root, ["update-index", flag, "-z", "--stdin"], env, pathsInput(names));
    }
    const held = await this.heldFiles(root);
    await this.git(root, [
      "add", "--all", "--sparse", "--", ":/", `:(top,exclude,glob)${SCRATCH_PREFIX}*/**`,
      ...held.map((file) => `:(top,exclude,literal)${file}`),
    ], env);
  }

  async heldList(dir) {
    return path.resolve(dir, await this.line(dir, ["rev-parse", "--git-path", "page-tools-held"]));
  }

  /** Files that only an earlier version ignored. No other version may pick them up. */
  async heldFiles(dir) {
    const list = await readFile(await this.heldList(dir), "utf8").catch(() => "");
    return list.split("\0").filter(Boolean);
  }

  /**
   * Records a folder's files, with uncommitted and new ones, as a commit. It uses its own
   * index, so nothing in the folder or its staging area changes.
   */
  async snapshot(root, message) {
    await this.recover(root);
    let head;
    try {
      head = await this.line(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
    } catch {
      throw new Error("This repository has no commits yet. Make a first commit, then try again.");
    }
    return this.withIndex(root, null, async (env) => {
      const index = env.GIT_INDEX_FILE;
      const own = path.resolve(root, await this.line(root, ["rev-parse", "--git-path", "index"]));
      // Starting from the real index lets Git skip unchanged files.
      if (existsSync(own)) {
        await copyFile(own, index);
        // Git compares file times with the index's own. A newer index would hide an edit
        // made in the same second as the last commit.
        const time = Math.floor((await stat(own)).mtimeMs / 1000);
        await utimes(index, time, time);
      }
      await this.stage(root, env);
      const tree = await this.line(root, ["write-tree"], env);
      if (tree === (await this.line(root, ["rev-parse", `${head}^{tree}`]))) return head;
      await this.changedFiles(root, head, tree);
      return this.line(root, ["commit-tree", tree, "-p", head, "-m", message]);
    });
  }

  async changedFiles(root, from, to, isCommandFile) {
    assertCommit(from);
    assertCommit(to);
    const fields = (
      await this.git(root, [...DIFF, "--raw", "--ignore-submodules=none", from, to])
    ).split("\0");
    const files = [];
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const [before, after] = fields[i].slice(1).split(" ");
      if (before === "160000" || after === "160000") throw nestedRepository(fields[i + 1]);
      const code = fields[i].at(-1);
      const filePath = fields[i + 1];
      files.push({
        path: filePath,
        status: code === "A" ? "added" : code === "D" ? "deleted" : "changed",
        ...(RUNS_CODE_RE.test(filePath) || isCommandFile?.(filePath) ? { runs: true } : {}),
      });
    }
    return files;
  }

  async create({ folder, id, name, deadline = Infinity }) {
    const project = await this.project(folder);
    const { root, prefix, home } = project;
    if (typeof id !== "string" || !/^[\w-]{8,64}$/.test(id)) throw new Error("Invalid copy id.");
    return this.exclusive(root, async () => {
      this.assertHomeApproved(project);
      const slug = String(name ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, 32)
        .replace(/^-+|-+$/g, "");
      const label = [slug, id.slice(0, 8)].filter(Boolean).join("-");
      const dir = path.join(home, label);
      const branch = `${BRANCH_PREFIX}${label}`;
      const cwd = path.join(dir, prefix);
      const marker = `refs/page-tools/${label}/base-${id}`;
      const previous = await this.line(root, ["for-each-ref", "--format=%(objectname)", marker]);
      const result = async (base) => {
        await this.assertWorktree(project, dir, branch);
        await contained(dir, cwd, "project copy");
        return { root, path: dir, cwd: this.approve(cwd), branch, base };
      };
      // Remember the original base even if the helper exits before checkout or the reply.
      if (previous && existsSync(path.join(dir, ".git"))) {
        await this.assertWorktree(project, dir, branch);
        const index = await this.line(dir, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
        if (!existsSync(index)) await this.checkout(dir, previous);
        return result(previous);
      }

      const base = previous || await this.snapshot(root, "Project as it was when the chat started");
      if (prefix && !(await this.git(root, [
        "--literal-pathspecs", "ls-tree", "-z", base, "--", prefix,
      ])).startsWith("040000 tree ")) {
        throw new Error(`"${prefix}" is not in the project version. Check which files Git ignores.`);
      }
      await mkdir(home, { recursive: true });
      if (await entry(dir) || await this.line(root, ["branch", "--list", branch])) {
        throw new Error(`A copy or branch named "${label}" already exists.`);
      }
      await this.git(root, ["update-ref", marker, base]);
      try {
        await this.git(root, ["worktree", "add", "--quiet", "--no-checkout", "-b", branch, dir, base]);
        await this.checkout(dir, base);
        return await result(base);
      } catch (error) {
        if ((await this.worktrees(root)).some((worktree) => worktree.path === dir)) {
          await this.git(root, ["worktree", "remove", "--force", dir]);
        }
        await this.git(root, ["update-ref", "-d", `refs/heads/${branch}`, base]);
        await this.git(root, ["update-ref", "-d", marker, base]);
        throw error;
      }
    }, deadline);
  }

  async checkout(dir, commit) {
    await this.withIndex(dir, commit, () => this.git(dir, ["reset", "--quiet", "--hard", commit]));
  }

  async check(input) {
    return this.withCopy(input, async (_, copy) => {
      await contained(copy.path, copy.cwd, "project copy");
      return { cwd: this.approve(copy.cwd) };
    });
  }

  async ignored(dir) {
    const files = await this.git(dir, [
      "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--",
      ...OUTPUT_FOLDERS.map((folder) => `:(exclude,glob)**/${folder}/**`),
    ]);
    const held = (await this.heldFiles(dir)).filter((file) => existsSync(path.join(dir, file)));
    return [...new Set([...files.split("\0").filter(Boolean), ...held])].slice(0, 20);
  }

  async save(input) {
    const { since } = input;
    assertCommit(since);
    return this.withCopy(input, async ({ root }, copy, refs) => {
      const commit = await this.snapshot(copy.path, "Agent changes");
      const files = await this.changedFiles(root, since, commit);
      const ignored = await this.ignored(copy.path);
      if (files.length) await this.git(root, ["update-ref", refs + commit, commit]);
      await this.git(copy.path, ["reset", "--quiet", "--mixed", "--no-refresh", commit]);
      return files.length || ignored.length ? { commit, files: files.length, ignored } : null;
    });
  }

  async goTo(input) {
    const { commit } = input;
    assertCommit(commit);
    return this.withCopy(input, async ({ root }, copy, refs) => {
      let current = await this.snapshot(copy.path, "Work kept before switching versions");
      const changes = await this.changedFiles(root, current, commit);
      // A hand-staged edit can differ from both the branch and the files now on disk.
      const staged = await this.line(copy.path, ["write-tree"]);
      const [head, working] = (await this.line(copy.path, [
        "rev-parse", "HEAD^{tree}", `${current}^{tree}`,
      ])).split("\n");
      if (staged !== head && staged !== working) {
        await this.changedFiles(root, head, staged);
        const index = await this.line(copy.path, ["commit-tree", staged, "-p", "HEAD", "-m", "Kept staged changes"]);
        current = await this.line(copy.path, ["commit-tree", working, "-p", index, "-m", "Kept working files"]);
      }
      const saved = current === copy.base || current === copy.at || current === commit ||
        copy.versions?.some((version) => version.commit === current) ||
        await this.line(root, ["for-each-ref", "--format=%(objectname)", refs + current]);
      if (!saved) await this.git(root, ["update-ref", `${refs}kept-${current}`, current]);

      const added = new Set(changes.filter((file) => file.status === "added").map((file) => file.path));
      if (added.size) {
        const parents = new Set();
        for (const file of added) {
          for (let dir = path.dirname(file); dir !== "."; dir = path.dirname(dir)) parents.add(dir);
        }
        const ignored = await this.git(copy.path, [
          "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--no-empty-directory",
        ]);
        for (const file of ignored.split("\0")) {
          if (file.endsWith("/") && parents.has(file.slice(0, -1))) {
            for (const target of added) {
              if (target.startsWith(file) && await entry(path.join(copy.path, target))) {
                throw new Error(`Move the ignored file "${target}" before changing versions.`);
              }
            }
          }
          for (let part = file.replace(/\/$/, ""); part && part !== "."; part = path.dirname(part)) {
            if (added.has(part) || parents.has(file)) {
              throw new Error(`Move the ignored file "${file}" before changing versions.`);
            }
          }
        }
      }
      // Include untracked additions so reset can remove them without cleaning ignored files.
      await this.git(copy.path, ["read-tree", "--reset", current]);
      await this.checkout(copy.path, commit);
      // Whatever Git now calls new was ignored until this version's rules went away.
      const left = (await this.git(copy.path, [
        "ls-files", "-z", "--others", "--exclude-standard",
      ])).split("\0").filter(Boolean);
      if (left.length > 0) {
        const held = new Set([...(await this.heldFiles(copy.path)), ...left]);
        await writeFile(await this.heldList(copy.path), [...held].join("\0"));
      }
      return saved ? {} : { kept: current };
    });
  }

  async merge(root, base, current, to) {
    try {
      const result = await this.git(root, [
        "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z",
        `--merge-base=${base}`, current, to,
      ]);
      return { tree: result.split("\0")[0] };
    } catch (error) {
      if (error.code !== 1) throw error;
      const clashes = error.stdout.split("\0").slice(1).filter(Boolean);
      if (!clashes.length) throw error;
      return { clashes };
    }
  }

  async compare({ folder, base, to, candidates, deadline }, operation) {
    assertCommit(base);
    assertCommit(to);
    const { root, prefix } = await this.project(folder);
    return this.exclusive(root, async () => {
      const current = await this.snapshot(root, "Project before applying a version");
      const tree = await this.line(root, ["rev-parse", `${current}^{tree}`]);
      for (const candidate of candidates) {
        assertCommit(candidate);
        const result = await this.merge(root, base, current, candidate);
        if (result.tree === tree) return operation(root, current, candidate, to, prefix);
      }
      return operation(root, current, base, to, prefix);
    }, deadline);
  }

  async files(input) {
    return this.compare(input, async (root, current, from, to, prefix) => {
      const files = await this.changedFiles(
        root,
        from,
        to,
        commandScriptMatcher(input.commands, prefix),
      );
      // Files that run come first, so a long list cannot hide them.
      files.sort((a, b) => Number(Boolean(b.runs)) - Number(Boolean(a.runs)));
      return { files: files.slice(0, MAX_LISTED_FILES), total: files.length };
    });
  }

  async apply(input) {
    return this.compare(input, async (root, current, from, to) => {
      if (from === to) return { ok: true, files: 0 };
      const { tree, clashes } = await this.merge(root, from, current, to);
      if (clashes) return { ok: false, clashes };
      const files = await this.changedFiles(root, current, tree);
      if (files.length) await this.writeChanges(root, current, tree, files);
      return { ok: true, files: files.length };
    });
  }

  /** Kept in Git's folder, where no version and no download of the project can contain it. */
  async journalFile(root) {
    return path.resolve(root, await this.line(root, ["rev-parse", "--git-path", "page-tools-apply.json"]));
  }

  async writeJournal(file, journal) {
    const next = `${file}.new`;
    await writeFile(next, JSON.stringify(journal), { flush: true });
    await rename(next, file);
  }

  /** For a project that is only being looked at. Costs nothing when no Apply broke off. */
  async repair(folder) {
    const { root } = await this.project(folder);
    if (!existsSync(await this.journalFile(root))) return;
    await this.exclusive(root, () => this.recover(root));
  }

  /** Puts back a project folder that a killed host left halfway through an Apply. */
  async recover(root) {
    const file = await this.journalFile(root);
    let journal;
    try {
      journal = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw new Error(`An interrupted Apply cannot be undone, because ${file} is damaged. Look for the original files in ${root}/${SCRATCH_PREFIX}*, then delete ${file}.`);
    }
    if (journal.pid !== process.pid && Date.now() - journal.at < APPLY_LIMIT_MS && isAlive(journal.pid)) {
      throw new Error(BUSY_ELSEWHERE);
    }
    const { scratch } = journal;
    if (path.dirname(scratch) !== root || !path.basename(scratch).startsWith(SCRATCH_PREFIX)) {
      throw new Error(`${file} is not valid.`);
    }
    const taken = await this.restore(root, journal);
    if (taken.length) {
      throw new Error(
        `Applying a version was interrupted, and these files were changed since: ${taken.join(", ")}. What they had before is in ${scratch}. Move or delete that folder to continue.`,
      );
    }
    await this.endApply(file, journal);
  }

  /** From here on only the leftovers are removed, also after an interruption. */
  async endApply(file, journal) {
    await this.writeJournal(file, { ...journal, files: [], dirs: [] });
    await rm(journal.scratch, { recursive: true, force: true });
    await rm(file);
  }

  /**
   * Undoes an Apply from any point, and can itself be repeated. Returns the files that somebody
   * else wrote meanwhile. Those stay, and so do their originals.
   */
  async restore(root, { scratch, files, dirs }) {
    const at = async (file) => {
      const dest = path.join(root, file);
      if (file.split("/").includes(".git")) throw new Error(`"${file}" is not a project file.`);
      await contained(root, path.dirname(dest), "project", true);
      return dest;
    };
    const taken = new Set();
    for (const [index, file] of files.entries()) {
      if (file.written === undefined && file.link === undefined) continue;
      const dest = await at(file.path);
      const aside = path.join(scratch, `undone-${index}`);
      if (!(await entry(aside))) {
        if (!(await isWritten(dest, file))) continue;
        await rename(dest, aside);
      }
      // Checked again where no editor saves, because one can have been faster than the move.
      if (!(await isWritten(aside, file)) && !(await putBack(aside, dest))) taken.add(file.path);
    }
    for (const dir of dirs) {
      await rmdir(await at(dir)).catch((error) => {
        // Not made yet, still a file, or it has somebody else's files.
        if (!["ENOENT", "ENOTDIR", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
      });
    }
    for (const { path: file, backup } of files) {
      if (backup === undefined) continue;
      const original = path.join(scratch, String(backup));
      if (!(await entry(original))) continue;
      const dest = await at(file);
      await mkdir(path.dirname(dest), { recursive: true });
      // What an editor saved here meanwhile is newer than the original.
      if (!(await putBack(original, dest))) taken.add(file);
    }
    return [...taken];
  }

  /**
   * Stage the result first. Renaming originals aside lets a rollback work even on a full disk,
   * and the journal lets the next operation do it when this process is killed.
   */
  async writeChanges(root, current, tree, files) {
    const journalFile = await this.journalFile(root);
    const scratch = path.join(root, `${SCRATCH_PREFIX}${randomUUID()}`);
    const staged = path.join(scratch, "new");
    const writes = files.filter((file) => file.status !== "deleted").map((file) => file.path);
    const journal = { pid: process.pid, at: Date.now(), scratch, files: [], dirs: [] };
    // Unlike a rename, link fails when another browser's host got here first.
    const claim = `${journalFile}.${process.pid}`;
    await writeFile(claim, JSON.stringify(journal), { flush: true });
    try {
      await link(claim, journalFile);
    } catch (error) {
      throw error.code === "EEXIST" ? new Error(BUSY_ELSEWHERE) : error;
    } finally {
      await rm(claim, { force: true });
    }
    try {
      await mkdir(scratch);
      // Read before the check below, so a save after either of them is noticed.
      const originals = new Map();
      for (const file of files) {
        if (file.status !== "added") {
          originals.set(file.path, await fingerprint(path.join(root, file.path)).catch(() => ""));
        }
      }
      await this.withIndex(root, tree, async (env) => {
        if (writes.length) await this.git(root, [
          "checkout-index", `--prefix=${staged}/`, "-z", "--stdin",
        ], env, pathsInput(writes));
        await this.git(root, ["read-tree", current], env);
        const modified = new Set((await this.git(root, [
          ...DIFF, "--name-only", "--ignore-submodules=all", current,
        ], env)).split("\0"));
        for (const file of files) {
          if (modified.has(file.path)) throw new Error(`"${file.path}" changed while applying. Try again.`);
        }
      });

      const dirs = new Set();
      for (const file of writes) {
        for (let dir = path.dirname(file); dir !== "." && !dirs.has(dir); dir = path.dirname(dir)) {
          if ((await entry(path.join(root, dir)))?.isDirectory()) break;
          dirs.add(dir);
        }
      }
      journal.dirs = [...dirs].sort((a, b) => b.length - a.length);
      for (const [index, { path: file, status }] of files.entries()) {
        const from = path.join(staged, file);
        const isLink = status !== "deleted" && (await lstat(from)).isSymbolicLink();
        journal.files.push({
          path: file,
          ...(status !== "added" ? { backup: index } : {}),
          ...(isLink ? { link: await readlink(from) } : {}),
          ...(status !== "deleted" && !isLink ? { written: await fingerprint(from) } : {}),
        });
      }
      // Some disks have no hard links. Without them the originals could not come back safely.
      const probe = path.join(scratch, "probe");
      await writeFile(probe, "");
      await link(probe, `${probe}-link`);
      await this.writeJournal(journalFile, journal);

      for (const { path: file, backup } of journal.files) {
        if (backup === undefined) continue;
        const dest = path.join(root, file);
        await contained(root, path.dirname(dest), "project", true);
        await rename(dest, path.join(scratch, String(backup)));
      }
      for (const { path: file, status } of files) {
        if (status !== "deleted") continue;
        for (let dir = path.dirname(file); dir !== "."; dir = path.dirname(dir)) {
          try {
            await rmdir(path.join(root, dir));
          } catch (error) {
            if (error.code === "ENOENT") continue;
            if (error.code === "ENOTEMPTY" || error.code === "EEXIST") break;
            throw error;
          }
        }
      }
      for (const { path: file, link: target, written } of journal.files) {
        if (target === undefined && written === undefined) continue;
        const dest = path.join(root, file);
        await contained(root, path.dirname(dest), "project", true);
        await mkdir(path.dirname(dest), { recursive: true });
        // Unlike rename, these cannot overwrite an ignored file or an editor's new file. On
        // macOS, link would follow a symbolic link.
        if (target !== undefined) await symlink(target, dest);
        else await link(path.join(staged, file), dest);
      }
      // Last, because an editor that had a file open can still write to it after the rename.
      for (const { path: file, backup } of journal.files) {
        if (backup === undefined) continue;
        if ((await fingerprint(path.join(scratch, String(backup)))) !== originals.get(file)) {
          throw new Error(`"${file}" changed while applying. Try again.`);
        }
      }
    } catch (error) {
      try {
        const taken = await this.restore(root, journal);
        if (taken.length) throw new Error(`Changed meanwhile: ${taken.join(", ")}.`);
        await this.endApply(journalFile, journal);
      } catch (restoreError) {
        throw new Error(`Could not restore all the files. Originals are in ${scratch}. ${restoreError.message}`);
      }
      throw new Error(`Could not apply the version. The original files were restored. ${error.message}`);
    }
    await this.endApply(journalFile, journal);
  }

  /** Removes a copy that holds no unsaved work. Its branch stays. */
  async remove(input) {
    return this.withCopy(input, async ({ root, home }, copy, refs) => {
      const ignored = await this.ignored(copy.path);
      if (ignored.length) return { removed: false, ignored };
      const current = await this.snapshot(copy.path, "Check for unsaved work");
      const head = await this.line(copy.path, ["rev-parse", "HEAD"]);
      if (current !== head || await this.git(copy.path, ["status", "--porcelain", "-uall", "--ignore-submodules=all"])) {
        return { removed: false, ignored };
      }
      // Git requires --force even for a clean worktree with uninitialized submodules.
      await this.git(root, ["worktree", "remove", "--force", copy.path]);
      const names = await this.git(root, ["for-each-ref", "--format=delete %(refname)", refs]);
      if (names) await this.git(root, ["update-ref", "--stdin"], {}, names);
      await rmdir(home).catch(() => {
        // Other copies are still there.
      });
      return { removed: true, ignored };
    });
  }

  /**
   * Where a project's one preview copy is. Several projects can share a repository, and the
   * extension builds the same name in `previewRoot`.
   */
  previewDir({ home, prefix }) {
    return path.join(home, ["preview", ...prefix.split("/").filter(Boolean)].join("."));
  }

  async openPreview(folder, deadline) {
    const project = await this.project(folder);
    const dir = this.previewDir(project);
    return this.exclusive(project.root, async () => {
      await this.assertWorktree(project, dir);
      const previewCwd = path.join(dir, project.prefix);
      await contained(dir, previewCwd, "preview copy");
      return { ...project, dir, previewCwd: this.approve(previewCwd) };
    }, deadline);
  }

  /** Where the preview's commands run: the site's web folder, or else the project folder. */
  async commandFolder({ dir, previewCwd }, folder) {
    if (!folder) return previewCwd;
    const cwd = await contained(dir, insideFolder(previewCwd, folder), "preview copy");
    if (!(await entry(cwd))) throw new Error(`This version has no folder "${folder}".`);
    return this.approve(cwd);
  }

  /** Puts a version in the preview copy, or the project folder as it is now. */
  async showInPreview({ folder, commit, commands, deadline = Infinity }) {
    const project = await this.project(folder);
    const { root, prefix, home } = project;
    if (commit !== undefined) assertCommit(commit);
    this.assertHomeApproved(project);
    const dir = this.previewDir(project);
    const cwd = path.join(dir, prefix);
    return this.exclusive(root, async () => {
      const target = commit ?? (await this.snapshot(root, "Project as it was when previewed"));
      const known = (await this.worktrees(root)).some((w) => w.path === dir);
      if (known && existsSync(dir)) {
        await this.assertWorktree(project, dir);
        await this.withIndex(dir, target, () =>
          this.git(dir, ["checkout", "--quiet", "--force", "--detach", target]));
        const data = commands.dataFolder?.trim();
        const keep = data
          ? ["-e", `/${path.relative(dir, insideFolder(cwd, data)).split(path.sep).join("/")}`]
          : [];
        await this.git(dir, ["clean", "-fdq", ...keep]);
      } else {
        await mkdir(home, { recursive: true });
        // Forced only for a copy that Git still lists although its folder is gone.
        const force = known ? ["--force"] : [];
        await this.git(root, ["worktree", "add", "--quiet", "--no-checkout", ...force, "--detach", dir, target]);
        await this.assertWorktree(project, dir);
        await this.checkout(dir, target);
      }
      await contained(dir, cwd, "preview copy");
      this.approve(cwd);
      if (commands.dataFolder) await this.dataFolder({ dir, previewCwd: cwd }, commands.dataFolder);
      for (const file of commands.copyFiles ?? []) {
        const from = await contained(root, insideFolder(project.cwd, file), "project");
        const to = await contained(dir, insideFolder(cwd, file), "preview copy", true);
        if (!existsSync(from) || !(await lstat(from)).isFile()) {
          throw new Error(`${file} is not a file in ${project.cwd}. Change it in Settings.`);
        }
        await mkdir(path.dirname(to), { recursive: true });
        if (await entry(to)) await rm(to);
        await copyFile(from, to, constants.COPYFILE_EXCL);
      }
      const key = await this.prepareKey(dir, prefix, target, commands);
      const done = await readFile(await this.preparedFile(dir), "utf8").catch(() => "");
      return { commit: target, cwd, needsPrepare: Boolean(commands.prepare) && key !== done };
    }, deadline);
  }

  async preparedFile(dir) {
    return path.resolve(
      dir,
      await this.line(dir, ["rev-parse", "--git-path", "page-tools-prepared"]),
    );
  }

  /** Changes when the prepare command or the locked packages do. */
  async prepareKey(dir, prefix, commit, { prepare, folder = "" }) {
    const folders = [...new Set(["", prefix, path.posix.join(prefix, folder)])];
    const list = (names) =>
      this.git(dir, [
        "ls-tree",
        "--full-tree",
        commit,
        "--",
        ...folders.flatMap((f) => names.map((name) => path.posix.join(f, name))),
      ]);
    const packages = (await list(LOCK_FILES)) || (await list(["package.json"]));
    return createHash("sha256").update(`${prepare ?? ""}\n${folder}\n${packages}`).digest("hex");
  }

  async markPrepared({ dir, prefix }, commands) {
    const head = await this.line(dir, ["rev-parse", "HEAD"]);
    await writeFile(
      await this.preparedFile(dir),
      await this.prepareKey(dir, prefix, head, commands),
    );
  }

  /** Where the preview's data folder is kept as it was before the first start. */
  seedFor({ home, prefix }, dataFolder) {
    const name = prefix ? `${prefix}\n${dataFolder}` : dataFolder;
    const key = createHash("sha256").update(name).digest("hex").slice(0, 12);
    return path.join(home, `preview-data-${key}`);
  }

  async keepSeed(preview, dataFolder) {
    const seed = this.seedFor(preview, dataFolder);
    const data = await this.dataFolder(preview, dataFolder);
    await contained(preview.home, seed, "preview data folder", true);
    if (existsSync(seed)) return;
    // Built aside and renamed into place, so a crash cannot leave half a copy.
    const partial = `${seed}.partial`;
    await rm(partial, { recursive: true, force: true });
    await mkdir(partial, { recursive: true });
    if (existsSync(data)) {
      // A version may later remove a tracked seed file. Never put it back as untracked data.
      const tracked = new Set(await this.trackedData(preview, data));
      await cp(data, path.join(partial, "data"), {
        recursive: true,
        verbatimSymlinks: true,
        filter: (file) => !tracked.has(path.relative(preview.dir, file)),
      });
    }
    await rename(partial, seed);
  }

  async restoreSeed(preview, dataFolder) {
    const seed = this.seedFor(preview, dataFolder);
    const data = await this.dataFolder(preview, dataFolder);
    const saved = path.join(seed, "data");
    await contained(preview.home, saved, "preview data folder", true);
    if (!existsSync(seed)) return;
    const tracked = await this.trackedData(preview, data);
    if (tracked.length) await this.checkDrivers(preview.dir);
    await rm(data, { recursive: true, force: true });
    if (existsSync(saved)) await cp(saved, data, { recursive: true, verbatimSymlinks: true });
    if (tracked.length) {
      await this.git(preview.dir, [
        "--literal-pathspecs", "restore", "--source=HEAD", "--worktree", "--", path.relative(preview.dir, data),
      ]);
    }
  }

  async trackedData({ dir }, data) {
    const files = await this.git(dir, [
      "--literal-pathspecs", "ls-tree", "-rz", "--name-only", "HEAD", "--", path.relative(dir, data),
    ]);
    return files.split("\0").filter(Boolean);
  }

  async dataFolder({ dir, previewCwd }, dataFolder) {
    return contained(dir, insideFolder(previewCwd, dataFolder), "preview copy", true);
  }
}
