import { execFile } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { validateWorkspaceDir } from "./acp-manager.mjs";
import { redactDiagnostic } from "./framing.mjs";
import { contained, insideFolder } from "./project-copies.mjs";

const run = promisify(execFile);
const MAX_DEPTH = 3;
/** Enough for a large repository, and an end for a home folder chosen by mistake. */
const MAX_FOLDERS = 2_000;
const SKIPPED = new Set(["node_modules", "dist", "build", "out", "target", "vendor", "venv"]);
/** Programs that pass a port on to a container or another computer. Their folder says nothing. */
const FORWARDER_RE =
  /docker|podman|colima|\blima|orbstack|vpnkit|containerd|rancher|qemu|gvproxy|kubectl|^ssh$/i;
/** Local reverse proxies that answer for other servers. Their folder says nothing about the site. */
const PROXY_RE =
  /(^|[\s/.-])(caddy|nginx|traefik|haproxy|envoy|portless|httpd|apache2|varnishd|mitmproxy|ngrok|cloudflared?)($|[\s.-])/i;
const SERVER_SCRIPTS = ["dev", "start", "serve", "develop"];
/** Programs that start a server for the user. Any other parent is the user's terminal or editor. */
const RUNNER_RE = /^(\S*\/)?(node \S*\/)?(npm|npx|pnpm|yarn|bun|bunx|make|just|(ba|z)?sh -c)\b/;
const MAX_RUNNERS = 4;
const MAX_COMMAND_CHARS = 500;
/** Tools that take their port as a flag. Most other servers read `$PORT`. */
const PORT_FLAGS = [
  [/^vite(?!\s+(build|optimize))\b/, "--port {port} --strictPort"],
  [/^(next|astro|nuxt|nuxi)\s+(dev|start|preview)\b/, "--port {port}"],
  [/^(webpack\s+serve|webpack-dev-server|ng\s+serve|vue-cli-service\s+serve)\b/, "--port {port}"],
];
const LOCKFILES = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

/** The folder inside `root`, empty for `root` itself, or null when it is somewhere else. */
function inside(root, dir) {
  const relative = path.relative(root, dir);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }
  return relative.split(path.sep).join("/");
}

function toolEnv(config) {
  return {
    ...process.env,
    PATH: `${config.envPath ?? process.env.PATH ?? ""}:/usr/sbin:/usr/bin`,
    // A browser starts the host without a language, and lsof then garbles folder names.
    LC_ALL: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8",
  };
}

async function lsof(config, args) {
  try {
    const { stdout } = await run("lsof", ["-nP", ...args], { env: toolEnv(config), timeout: 5_000 });
    return stdout.split("\n");
  } catch (err) {
    // It exits with a number when it found nothing, or not all that was asked for.
    if (typeof err.code !== "number") {
      throw new Error("This computer could not say which folder the site's server runs in.");
    }
    return String(err.stdout ?? "").split("\n");
  }
}

/** The processes listening on a port, with the folder each runs in when it can be read. */
async function serversOn(port, config) {
  const servers = new Map();
  let current;
  const read = (lines) => {
    for (const line of lines) {
      const value = line.slice(1);
      if (line[0] === "p") {
        current = servers.get(value) ?? { command: "", folder: "" };
        servers.set(value, current);
      } else if (line[0] === "c") current.command = value;
      else if (line[0] === "n") current.folder = value;
    }
  };
  read(await lsof(config, [`-iTCP:${port}`, "-sTCP:LISTEN", "+c", "0", "-Fpc"]));
  if (servers.size > 0) {
    read(await lsof(config, ["-a", "-p", [...servers.keys()].join(","), "-d", "cwd", "-Fpn"]));
  }
  return [...servers].map(([pid, server]) => ({ pid, ...server }));
}

/**
 * How the server on a port was started: its own command, then the ones that ran it. Without
 * its environment, which can hold secrets.
 *
 * @param {{ port: number }} input
 */
export async function serverCommands({ port }, config = {}) {
  const [server] = await serversOn(port, config);
  if (!server || FORWARDER_RE.test(server.command)) return { commands: [] };
  const commands = [];
  for (let pid = server.pid; Number(pid) > 1 && commands.length < MAX_RUNNERS; ) {
    const { stdout } = await run("ps", ["-ww", "-o", "ppid=,args=", "-p", pid], {
      env: toolEnv(config),
    }).catch(() => ({ stdout: "" }));
    const [, parent, args] = /^\s*(\d+)\s+(.+)/.exec(stdout) ?? [];
    if (!args || (commands.length > 0 && !RUNNER_RE.test(args))) break;
    commands.push(redactDiagnostic(args).slice(0, MAX_COMMAND_CHARS));
    pid = parent;
  }
  return { commands };
}

/** Folders with a `package.json` that can start a server, nearest first. */
async function packageFolders(root) {
  const found = [];
  let level = [""];
  let left = MAX_FOLDERS;
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0 && left > 0; depth += 1) {
    const batch = level.sort().slice(0, left);
    left -= batch.length;
    const read = await Promise.all(batch.map(async (folder) => {
      const entries = await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
      const manifest = entries.some((e) => e.name === "package.json" && e.isFile())
        ? await readFile(path.join(root, folder, "package.json"), "utf8").then(JSON.parse).catch(() => null)
        : null;
      return {
        folder,
        starts: SERVER_SCRIPTS.some((name) => typeof manifest?.scripts?.[name] === "string"),
        children: entries
          .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIPPED.has(e.name))
          .map((e) => path.posix.join(folder, e.name)),
      };
    }));
    found.push(...read.filter(({ starts }) => starts).map(({ folder }) => folder));
    level = read.flatMap(({ children }) => children);
  }
  return found;
}

/** The flags that make a script's server use the preview's port, or nothing when unknown. */
function portFlags(script) {
  // Flags after the script's name reach only its last command.
  const last = script.split(/&&|;/).at(-1).trim();
  if (/[|&]/.test(last) || /\s(-p|--port)\b/.test(last)) return "";
  const command = last.replace(/^(cross-env\s+|npx\s+|bunx\s+|\w+=\S+\s+)+/, "");
  return PORT_FLAGS.find(([tool]) => tool.test(command))?.[1] ?? "";
}

/**
 * Commands that may start a project's preview, read from its `package.json`. The user has to
 * look at them before they run, because an agent can change that file. `isGuess` says that
 * nothing shows whether the server uses the preview's port.
 *
 * @param {{ folder: string; web?: string }} input
 */
export async function suggestPreview({ folder, web }, config = {}) {
  const project = validateWorkspaceDir(folder, config);
  if (!project.ok) throw new Error(project.error);
  const root = project.resolvedCwd;
  const dir = web ? await contained(root, insideFolder(root, web), "project folder") : root;
  const manifest = await readFile(path.join(dir, "package.json"), "utf8").then(JSON.parse).catch(() => null);
  const name = SERVER_SCRIPTS.find((script) => typeof manifest?.scripts?.[script] === "string");
  if (!name) return null;
  let manager;
  for (let at = dir; !manager && inside(root, at) !== null; at = path.dirname(at)) {
    const files = new Set(await readdir(at).catch(() => []));
    manager = LOCKFILES.find(([file]) => files.has(file))?.[1];
  }
  const flags = portFlags(manifest.scripts[name]);
  const run = `${manager ?? "npm"} run ${name}`;
  return {
    // Only npm needs the dashes. Others pass them on to the script.
    start: flags ? `${run}${(manager ?? "npm") === "npm" ? " --" : ""} ${flags}` : run,
    ...(manager ? { prepare: `${manager} install` } : {}),
    from: path.posix.join(web ?? "", "package.json"),
    ...(flags ? {} : { isGuess: true }),
  };
}

async function gitRoot(folder, config) {
  const args = ["-C", folder, "rev-parse", "--show-toplevel"];
  return run("git", args, { env: toolEnv(config) }).then(({ stdout }) => stdout.trim(), () => null);
}

/** Whether an agent may be sent here: approved, and not the whole home folder. */
function canBeProject(folder, config) {
  return validateWorkspaceDir(folder, config).ok && inside(folder, homedir()) === null;
}

/**
 * Finds the project of the site on a port, or of a page opened from a folder. An agent can
 * write there without another click, so only the Git repository around it counts.
 *
 * @param {{ port?: number; folder?: string }} input
 * @returns {Promise<{ project?: string; problem?: string; suggestion?: string }>}
 */
export async function findProject({ port, folder: pageFolder }, config = {}) {
  const server = pageFolder ? "This page" : `The server on port ${port}`;
  // Directory URLs end with a slash. Show and save a native path, preserving drive roots.
  let folders = [pageFolder && path.isAbsolute(pageFolder) ? path.resolve(pageFolder) : pageFolder];
  if (!pageFolder) {
    const servers = await serversOn(port, config);
    if (servers.length === 0) {
      return { problem: `No server was found on port ${port} of this computer.` };
    }
    if (servers.some(({ command }) => FORWARDER_RE.test(command))) {
      return { problem: `${server} runs in a container or on another computer, so its folder is not known.` };
    }
    if (servers.some(({ command }) => PROXY_RE.test(command))) {
      return { problem: `${server} is answered by a local proxy, so its project folder is not known.` };
    }
    folders = [...new Set(servers.flatMap(({ folder }) => folder || []))];
  }
  const roots = new Set();
  for (const folder of folders) {
    const root = await gitRoot(folder, config);
    if (root) roots.add(root);
  }
  if (roots.size > 1) {
    return { problem: `Servers of different projects run on port ${port}: ${[...roots].join(", ")}.` };
  }
  const [root] = roots;
  if (!root) {
    const [folder] = folders;
    if (!folder) return { problem: `${server} does not say which folder it runs in.` };
    return {
      problem: `${server} runs in ${folder}, which is not in a Git repository.`,
      ...(canBeProject(folder, config) ? { suggestion: folder } : {}),
    };
  }
  if (path.basename(path.dirname(root)).endsWith(".page-tools")) {
    return { problem: `${server} runs from a chat's separate copy, not from a project: ${root}.` };
  }
  if (!validateWorkspaceDir(root, config).ok) {
    return { problem: `${server} runs from ${root}, which is outside the approved folders.` };
  }
  if (!canBeProject(root, config)) {
    return { problem: `${server} belongs to a Git repository that holds your whole home folder.` };
  }
  return { project: root };
}

/**
 * Finds the folder inside a project that a site's server runs from. `port` is the site's own
 * port on this computer. `web` is a folder the user chose, which has to exist.
 *
 * @param {{ folder: string; port?: number; web?: string }} input
 */
export async function findWebFolders({ folder, port, web }, config = {}) {
  const project = validateWorkspaceDir(folder, config);
  if (!project.ok) throw new Error(project.error);
  const root = project.resolvedCwd;
  if (web) {
    const chosen = await contained(root, insideFolder(root, web), "project folder");
    if (!(await stat(chosen).catch(() => null))?.isDirectory()) {
      throw new Error(`There is no folder "${web}" in the project.`);
    }
  }
  const [servers, folders] = await Promise.all([
    Number.isInteger(port)
      ? serversOn(port, config).then(
          (found) =>
            found.flatMap(({ command, folder: dir }) =>
              dir && !FORWARDER_RE.test(command) && !PROXY_RE.test(command) ? dir : []),
          // The folders with a start script can still be listed.
          () => [],
        )
      : [],
    packageFolders(root),
  ]);
  const running = servers.map((dir) => inside(root, dir)).find((dir) => dir !== null);
  if (running !== undefined) return { folders, running };
  // A server started above the project folder can still serve it.
  const other = servers.find((dir) => inside(dir, root) === null);
  const otherProject = other && ((await gitRoot(other, config)) ?? other);
  const elsewhere = otherProject && canBeProject(otherProject, config) ? otherProject : undefined;
  return { folders, ...(elsewhere ? { elsewhere } : {}) };
}
