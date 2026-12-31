import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { encodeNative } from "../packages/page-tools-extension/native-host/framing.mjs";
import { createNativeHostRuntime } from "../packages/page-tools-extension/native-host/host.mjs";
import { freePort, previewAddress, PreviewServers } from "../packages/page-tools-extension/native-host/preview-server.mjs";
import { ProjectCopies } from "../packages/page-tools-extension/native-host/project-copies.mjs";
import { previewCommandsProblem, type PreviewCommands } from "../packages/page-tools-extension/src/project-copies";

const cleanups: (() => unknown)[] = [];
after(async () => {
  for (const clean of cleanups.reverse()) await clean();
});

/** Answers with its page and the visits it counted in its data folder. */
const SERVER = `
const { createServer } = require("node:http");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
createServer((req, res) => {
  if (req.url === "/visit") {
    mkdirSync("data", { recursive: true });
    let visits = 0;
    try { visits = Number(readFileSync("data/visits", "utf8")); } catch {}
    writeFileSync("data/visits", String(visits + 1));
  }
  let visits = "0";
  try { visits = readFileSync("data/visits", "utf8"); } catch {}
  res.end(readFileSync("page.txt", "utf8") + "|visits " + visits);
}).listen(Number(process.env.PORT), "127.0.0.1");
`;

const COMMANDS: PreviewCommands = {
  start: "node server.js",
  address: "http://127.0.0.1:{port}/",
  readyText: "visits",
  dataFolder: "data",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
}

/** A project with a commit, plus an uncommitted edit, a staged edit and a new file. */
function newProject() {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "pt-copies-")));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, "shop");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  const write = (file: string, text: string, dir = root) =>
    writeFileSync(path.join(dir, file), text);
  write("page.txt", "one\n");
  write("other.txt", "a\nb\nc\nd\ne\nf\ng\nh\n");
  write("server.js", SERVER);
  write(".gitignore", "data/\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "start");
  write("page.txt", "two\n");
  write("staged.txt", "staged\n");
  git(root, "add", "staged.txt");
  write("new.txt", "new\n");
  const read = (file: string, dir = root) => readFileSync(path.join(dir, file), "utf8");
  const state = () => [git(root, "status", "--porcelain"), git(root, "rev-parse", "HEAD")];
  return { home, root, write, read, state, config: { allowedWorkspaceRoots: [home] } };
}

test("a copy starts from uncommitted work and leaves the project folder alone", async () => {
  const project = newProject();
  const before = project.state();
  const copies = new ProjectCopies({ config: project.config });
  const made = await copies.create({ folder: project.root, id: "chat-0001", name: "Fix header!" });
  assert.equal(made.branch, "page-tools/fix-header-chat-000");
  for (const [file, text] of [
    ["page.txt", "two\n"],
    ["staged.txt", "staged\n"],
    ["new.txt", "new\n"],
  ]) {
    assert.equal(project.read(file, made.path), text);
  }

  const copy = { ...made, versions: [] };
  const at = { folder: project.root, copy };
  assert.equal(await copies.save({ ...at, since: made.base }), null, "nothing changed yet");
  project.write("page.txt", "three\n", made.path);
  project.write("package.json", "{}\n", made.path);
  const saved = await copies.save({ ...at, since: made.base });
  assert.ok(saved);
  assert.equal(saved.files, 2);
  assert.deepEqual(project.state(), before);
  const { files } = await copies.files({
    folder: project.root,
    base: made.base,
    candidates: [],
    to: saved.commit,
  });
  assert.deepEqual(files, [
    { path: "package.json", status: "added", runs: true },
    { path: "page.txt", status: "changed" },
  ]);

  await copies.goTo({ ...at, commit: made.base });
  assert.equal(project.read("page.txt", made.path), "two\n");
  assert.equal(existsSync(path.join(made.path, "package.json")), false);

  project.write("page.txt", "unsaved\n", made.path);
  assert.deepEqual(await copies.remove(at), { removed: false, ignored: [] });
  await copies.goTo({ ...at, commit: made.base });
  assert.deepEqual(await copies.remove(at), { removed: true, ignored: [] });
  assert.equal(existsSync(made.path), false);
  assert.ok(git(project.root, "branch", "--list", made.branch), "the branch stays");
  assert.deepEqual(project.state(), before);
});

test("an edit made in the same second as the last commit is not missed", async () => {
  const project = newProject();
  const file = path.join(project.root, "page.txt");
  // Same size and time as what Git last saw, so only the index's age gives the edit away.
  const second = Math.floor(Date.now() / 1000) - 60;
  git(project.root, "config", "core.trustctime", "false");
  utimesSync(file, second, second);
  git(project.root, "add", ".");
  git(project.root, "commit", "-qm", "two");
  project.write("page.txt", "six\n");
  utimesSync(file, second, second);
  utimesSync(path.join(project.root, ".git", "index"), second, second);

  const copies = new ProjectCopies({ config: project.config });
  const made = await copies.create({ folder: project.root, id: "chat-0004", name: "" });
  assert.equal(project.read("page.txt", made.path), "six\n");
});

test("applying keeps other edits, and changes nothing when they clash", async () => {
  const project = newProject();
  const copies = new ProjectCopies({ config: project.config });
  const made = await copies.create({ folder: project.root, id: "chat-0002", name: "" });
  const at = { folder: project.root, copy: { ...made, versions: [] } };
  project.write("other.txt", "A\nb\nc\nd\ne\nf\ng\nh\n", made.path);
  project.write("page.txt", "agent\n", made.path);
  const saved = await copies.save({ ...at, since: made.base });
  assert.ok(saved);
  const change = { folder: project.root, base: made.base, to: saved.commit, candidates: [] };

  project.write("page.txt", "mine\n");
  assert.deepEqual(await copies.apply(change), { ok: false, clashes: ["page.txt"] });
  assert.equal(project.read("page.txt"), "mine\n");
  assert.equal(project.read("other.txt")[0], "a", "no file is applied when one clashes");

  project.write("page.txt", "two\n");
  project.write("other.txt", "a\nb\nc\nd\ne\nf\ng\nH\n");
  const head = git(project.root, "rev-parse", "HEAD");
  assert.deepEqual(await copies.apply(change), { ok: true, files: 2 });
  assert.equal(project.read("other.txt"), "A\nb\nc\nd\ne\nf\ng\nH\n");
  assert.equal(project.read("page.txt"), "agent\n");
  assert.equal(git(project.root, "rev-parse", "HEAD"), head);
});

test("copies are refused outside approved folders, without Git, and when Git moved them", async () => {
  const project = newProject();
  const onlyProject = new ProjectCopies({ config: { allowedWorkspaceRoots: [project.root] } });
  const input = { folder: project.root, id: "chat-0003", name: "x" };
  await assert.rejects(onlyProject.create(input), /is not an approved folder/);
  assert.equal(existsSync(`${project.root}.page-tools`), false, "nothing is created");
  const plain = path.join(project.home, "plain");
  mkdirSync(plain);
  const copies = new ProjectCopies({ config: project.config });
  await assert.rejects(copies.create({ ...input, folder: plain }), /needs a Git repository/);

  const made = await copies.create(input);
  const copy = { ...made, versions: [] };
  const folder = project.root;
  // A page or a damaged database must not be able to point an operation somewhere else.
  await assert.rejects(copies.check({ folder, copy: { ...copy, path: project.root } }), /not made/);
  await assert.rejects(copies.goTo({ folder, copy: { ...copy, branch: "main" }, commit: made.base }), /not made/);
  await assert.rejects(copies.goTo({ folder, copy, commit: "--hard" }), /not valid/);
  git(made.path, "switch", "-qc", "elsewhere");
  await assert.rejects(copies.check({ folder, copy }), /another Git branch/);
  git(made.path, "switch", "-q", made.branch);
  await copies.check({ folder, copy });
  rmSync(made.path, { recursive: true, force: true });
  await assert.rejects(copies.check({ folder, copy }), /is gone/);
});

test("preview settings cannot leave this computer or the project", async () => {
  assert.equal(previewAddress("http://127.0.0.1:{port}/api", 4000).href, "http://127.0.0.1:4000/api");
  for (const address of ["http://example.com:{port}/", "https://localhost:{port}/", "http://localhost:3000/"]) {
    assert.throws(() => previewAddress(address, 4000));
    assert.ok(previewCommandsProblem({ start: "x", address }), address);
  }
  assert.ok(previewCommandsProblem({ start: " " }));
  assert.ok(previewCommandsProblem({ start: "x", dataFolder: "../data" }));
  assert.equal(previewCommandsProblem(COMMANDS), null);

  const project = newProject();
  const copies = new ProjectCopies({ config: project.config });
  const show = (commands: Partial<PreviewCommands>) =>
    copies.showInPreview({
      folder: project.root,
      commit: undefined,
      commands: { ...COMMANDS, ...commands },
    });
  for (const file of ["../secret", "/etc/hosts", "missing.env"]) {
    await assert.rejects(show({ copyFiles: [file] }), /inside the project|is not a file/);
  }
  await show({});
  const outside = path.join(project.home, "outside");
  mkdirSync(outside);
  writeFileSync(path.join(outside, "keep"), "keep");
  symlinkSync(outside, path.join(`${project.root}.page-tools`, "preview", "data"));
  const preview = await copies.openPreview(project.root);
  await assert.rejects(copies.keepSeed(preview, "data"), /leaves the preview copy/);
  assert.ok(existsSync(path.join(outside, "keep")));
});

function fixture() {
  const project = newProject();
  const copies = new ProjectCopies({ config: project.config });
  const create = (folder = project.root) => copies.create({ folder, id: "chat-1000", name: "test" });
  return { ...project, copies, create };
}

test("snapshots read flagged files on disk but keep missing sparse files and the actual index", async () => {
  const { root, read, write, create } = fixture();
  mkdirSync(path.join(root, "hidden"));
  write("hidden/edit", "before");
  write("hidden/missing", "keep");
  git(root, "add", ".");
  git(root, "commit", "-qm", "files");
  git(root, "sparse-checkout", "set", "--cone", "--sparse-index", "visible");
  mkdirSync(path.join(root, "hidden"), { recursive: true });
  write("hidden/edit", "sparse edit");
  git(root, "update-index", "--assume-unchanged", "page.txt", "staged.txt");
  rmSync(path.join(root, "staged.txt"));
  git(root, "update-index", "--skip-worktree", "other.txt");
  write("page.txt", "assumed");
  write("other.txt", "skipped");
  const index = readFileSync(path.join(root, ".git/index"));
  const made = await create();
  assert.deepEqual(readFileSync(path.join(root, ".git/index")), index);
  assert.equal(read("page.txt", made.path), "assumed");
  assert.equal(read("staged.txt", made.path), "staged\n");
  assert.equal(read("other.txt", made.path), "skipped");
  assert.equal(read("hidden/edit", made.path), "sparse edit");
  assert.equal(read("hidden/missing", made.path), "keep");
});

test("nested repositories cannot vanish into a version, even with no commit", async () => {
  const { root, create, copies, write } = fixture();
  const dir = path.join(root, "nested");
  mkdirSync(dir);
  git(dir, "init", "-q");
  await assert.rejects(create(), /nested.*Git repository/);
  write("nested/file", "module");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "module");
  await assert.rejects(create(), /nested.*Git repository/);
  git(root, "-c", "advice.addEmbeddedRepo=false", "add", "nested");
  await assert.rejects(create(), /nested.*Git repository/);
  git(root, "commit", "-qm", "tracked submodule");
  const copy = await create();
  assert.deepEqual(await copies.remove({ folder: root, copy }), { removed: true, ignored: [] });
  write("nested/file", "changed");
  await assert.rejects(create(), /nested.*submodule/);
  git(dir, "commit", "-qam", "changed");
  await assert.rejects(create(), /nested.*submodule/);
});

test("local filters and merge drivers are refused; diff programs never run", async () => {
  const { root, copies, write, create } = fixture();
  const flag = path.join(root, "ran");
  git(root, "config", "extensions.worktreeConfig", "true");
  for (const command of ["clean", "process", "smudge"]) {
    git(root, "config", "--worktree", `filter.mine.${command}`, `touch "${flag}"; cat`);
    write(".gitattributes", "*.txt filter=mine\n");
    await assert.rejects(create(), /local Git filter/);
    assert.equal(existsSync(flag), false);
    git(root, "config", "--worktree", "--unset", `filter.mine.${command}`);
  }
  git(root, "config", "filter.other.clean", `touch "${flag}"; cat`);
  git(root, "config", "diff.external", `touch "${flag}"`);
  git(root, "config", "diff.mine.textconv", `touch "${flag}"`);
  write(".gitattributes", "*.txt diff=mine merge=mine\n");
  const copy = await create();
  write("page.txt", "changed", copy.path);
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);
  const apply = () => copies.apply({ folder: root, base: copy.base, to: saved.commit, candidates: [] });
  git(root, "config", "merge.mine.driver", `touch "${flag}"`);
  await assert.rejects(apply(), /local merge driver/);
  git(root, "config", "--unset", "merge.mine.driver");
  assert.deepEqual(await apply(), { ok: true, files: 1 });
  assert.equal(existsSync(flag), false);
});

test("saved versions and hand-made edits stay reachable when switching; ignored files stay on disk", async () => {
  const { root, copies, create, read, write } = fixture();
  const copy = await create();
  const at = { folder: root, copy };
  const refs = `refs/page-tools/${path.basename(copy.path)}/`;
  write("page.txt", "saved", copy.path);
  write(".gitignore", "data/\n*.local\n", copy.path);
  const saved = await copies.save({ ...at, since: copy.base });
  assert.ok(saved);
  assert.equal(git(root, "rev-parse", refs + saved.commit), saved.commit);
  write("manual", "committed", copy.path);
  git(copy.path, "add", "manual");
  git(copy.path, "commit", "-qm", "by hand");
  const manual = git(copy.path, "rev-parse", "HEAD");
  write("manual", "edited", copy.path);
  write("added", "never staged", copy.path);
  write("secret.local", "ignored", copy.path);
  const { kept } = await copies.goTo({ ...at, commit: copy.base });
  assert.ok(kept);
  assert.equal(git(root, "rev-parse", `${refs}kept-${kept}`), kept);
  assert.equal(git(root, "rev-parse", `${kept}^`), manual);
  assert.equal(git(root, "show", `${kept}:manual`), "edited");
  assert.equal(git(root, "show", `${kept}:added`), "never staged");
  assert.equal(read("secret.local", copy.path), "ignored");
  assert.equal(existsSync(path.join(copy.path, "added")), false);
  assert.equal(git(copy.path, "rev-parse", "HEAD"), copy.base);
  git(root, "config", "status.showUntrackedFiles", "no");
  // The starting point does not ignore this file, but only the first version made it.
  assert.equal(await copies.save({ ...at, since: copy.base }).then((s) => s?.files), 0);
  write("page.txt", "another version", copy.path);
  const other = await copies.save({ ...at, since: copy.base });
  assert.deepEqual([other?.files, other?.ignored], [1, ["secret.local"]]);
  await copies.goTo({ ...at, commit: copy.base });
  assert.deepEqual(await copies.remove(at), { removed: false, ignored: ["secret.local"] });
  rmSync(path.join(copy.path, "secret.local"));
  assert.deepEqual(await copies.goTo({ ...at, commit: saved.commit }), {});
  assert.deepEqual(await copies.remove(at), { removed: true, ignored: [] });
  assert.equal(git(root, "for-each-ref", refs), "");
});

test("switching preserves intermediate staged edits and refuses to overwrite ignored data", async () => {
  const { root, create, copies, write, read } = fixture();
  const copy = await create();
  const at = { folder: root, copy };
  mkdirSync(path.join(copy.path, "data"));
  write("data/state", "tracked", copy.path);
  git(copy.path, "add", "-f", "data/state");
  const saved = await copies.save({ ...at, since: copy.base });
  assert.ok(saved);
  write("page.txt", "staged", copy.path);
  git(copy.path, "add", "page.txt");
  write("page.txt", "working", copy.path);
  const { kept } = await copies.goTo({ ...at, commit: copy.base });
  assert.ok(kept);
  assert.equal(git(root, "show", `${kept}^:page.txt`), "staged");
  assert.equal(git(root, "show", `${kept}:page.txt`), "working");
  mkdirSync(path.join(copy.path, "data"), { recursive: true });
  write("data/state", "private", copy.path);
  await assert.rejects(copies.goTo({ ...at, commit: saved.commit }), /ignored file/);
  assert.equal(read("data/state", copy.path), "private");
});

test("ignored files prevent removal, but dependency and build output do not", async () => {
  const { root, copies, create, write } = fixture();
  const copy = await create();
  const at = { folder: root, copy };
  for (const folder of ["data/node_modules/pkg", "data/sub/dist", "data/.next"]) {
    mkdirSync(path.join(copy.path, folder), { recursive: true });
    write(`${folder}/output`, "build", copy.path);
  }
  const ignored = Array.from({ length: 23 }, (_, i) => `data/private-${i}`).sort();
  for (const file of ignored) write(file, "private", copy.path);
  assert.deepEqual(await copies.save({ ...at, since: copy.base }), {
    commit: copy.base, files: 0, ignored: ignored.slice(0, 20),
  });
  assert.deepEqual(await copies.remove(at), { removed: false, ignored: ignored.slice(0, 20) });
  for (const file of ignored) rmSync(path.join(copy.path, file));
  assert.deepEqual(await copies.remove(at), { removed: true, ignored: [] });
});

test("a later Apply detects a restored version and a lost answer, leaving staging intact", async () => {
  const { root, copies, create, read, write } = fixture();
  git(root, "add", ".");
  git(root, "commit", "-qm", "foundation");
  write("staged.txt", "project staging");
  git(root, "add", "staged.txt");
  const staged = git(root, "diff", "--cached");
  const copy = await create();
  const at = { folder: root, copy };
  write("page.txt", "first", copy.path);
  const first = await copies.save({ ...at, since: copy.base });
  assert.ok(first);
  const a = { folder: root, base: copy.base, to: first.commit, candidates: [first.commit] };
  assert.deepEqual(await copies.apply(a), { ok: true, files: 1 });
  assert.deepEqual(await copies.apply(a), { ok: true, files: 0 });
  assert.deepEqual(await copies.files(a), { total: 0, files: [] });
  write("other.txt", "second", copy.path);
  const second = await copies.save({ ...at, since: first.commit });
  assert.ok(second);
  const b = { ...a, to: second.commit, candidates: [second.commit, first.commit] };
  assert.equal((await copies.files(b)).total, 1);
  git(root, "restore", "page.txt");
  assert.equal((await copies.files(b)).total, 2);
  assert.deepEqual(await copies.apply(b), { ok: true, files: 2 });
  assert.equal(read("page.txt"), "first");
  assert.equal(read("other.txt"), "second");
  assert.equal(git(root, "diff", "--cached"), staged);
});

test("a moved repeated block is edited in its original context, not at the old line number", async () => {
  const { root, copies, create, read, write } = fixture();
  const block = (name: string, text = "value") => `${name}\na\nb\nc\n${text}\nd\ne\nf\n`;
  write("page.txt", block("one") + block("two") + block("three"));
  const copy = await create();
  write("page.txt", block("one") + block("two", "new") + block("three"), copy.path);
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);
  write("page.txt", block("extra") + block("one") + block("two") + block("three"));
  assert.deepEqual(await copies.apply({ folder: root, base: copy.base, to: saved.commit, candidates: [] }),
    { ok: true, files: 1 });
  assert.equal(read("page.txt"), block("extra") + block("one") + block("two", "new") + block("three"));
});

test("apply rolls back earlier writes when a later file is blocked by ignored data", async () => {
  const { root, copies, create, read, write } = fixture();
  const copy = await create();
  write("page.txt", "agent", copy.path);
  write("z.txt", "agent", copy.path);
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);
  write(".git/info/exclude", "z.txt\n");
  write("z.txt", "ignored");
  await assert.rejects(copies.apply({ folder: root, base: copy.base, to: saved.commit, candidates: [] }),
    /original files were restored/);
  assert.equal(read("page.txt"), "two\n");
  assert.equal(read("z.txt"), "ignored");
});

test("Apply rejects an editor save made after the snapshot", async () => {
  const { root, copies, create, read, write } = fixture();
  const copy = await create();
  write("page.txt", "agent", copy.path);
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);
  const merge = copies.merge.bind(copies);
  copies.merge = async (...args) => {
    const result = await merge(...args);
    write("page.txt", "later edit");
    return result;
  };
  await assert.rejects(copies.apply({ folder: root, base: copy.base, to: saved.commit, candidates: [] }),
    /changed while applying/);
  assert.equal(read("page.txt"), "later edit");
});

/** Every file of a project with its content, without Git's own. */
function contents(root: string): Record<string, string> {
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.split(path.sep)[0] !== ".git")
    .sort();
  return Object.fromEntries(files.map((file) => {
    const full = path.join(root, file);
    const info = lstatSync(full);
    if (info.isDirectory()) return [file, "folder"];
    return [file, info.isSymbolicLink() ? `-> ${readlinkSync(full)}` : readFileSync(full, "utf8")];
  }));
}

/** A saved version that changes, deletes and adds files, also in folders and as a link. */
async function manyChanges() {
  const project = fixture();
  const { root, copies, create, write } = project;
  mkdirSync(path.join(root, "old"));
  write("old/gone.txt", "uncommitted\n");
  const copy = await create();
  write("page.txt", "agent\n", copy.path);
  rmSync(path.join(copy.path, "old"), { recursive: true });
  mkdirSync(path.join(copy.path, "added/deep"), { recursive: true });
  write("added/deep/file.txt", "added\n", copy.path);
  symlinkSync("page.txt", path.join(copy.path, "shortcut"));
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);
  const input = { folder: root, base: copy.base, to: saved.commit, candidates: [saved.commit] };
  return { ...project, input };
}

/** Puts a project's files back to what `contents` read. */
function reset(root: string, files: Record<string, string>): void {
  for (const file of Object.keys(contents(root))) {
    rmSync(path.join(root, file), { recursive: true, force: true });
  }
  rmSync(path.join(root, ".git/page-tools-apply.json"), { force: true });
  for (const [file, text] of Object.entries(files)) {
    if (text === "folder") mkdirSync(path.join(root, file), { recursive: true });
    else writeFileSync(path.join(root, file), text);
  }
}

/** Runs `call` in a process that is killed before the given file operation inside `method`. */
function killedAt(step: number, method: "writeChanges" | "restore", call: string, config: object) {
  const module = pathToFileURL(path.resolve("packages/page-tools-extension/native-host/project-copies.mjs"));
  return spawnSync(process.execPath, ["--input-type=module", "-e", `
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    const { ProjectCopies } = await import(${JSON.stringify(module.href)});
    const copies = new ProjectCopies({ config: ${JSON.stringify(config)} });
    const method = copies.${method}.bind(copies);
    copies.${method} = (...args) => {
      let left = ${step};
      for (const name of ["rename", "link", "symlink", "mkdir", "rmdir", "rm", "writeFile"]) {
        const real = fs[name];
        fs[name] = (...args) => {
          if (--left === 0) process.kill(process.pid, "SIGKILL");
          return real(...args);
        };
      }
      syncBuiltinESMExports();
      return method(...args);
    };
    console.log(JSON.stringify(await copies.${call} ?? null));
  `], { encoding: "utf8" });
}

test("a host killed at any step of Apply leaves the project as it was or fully changed", async () => {
  const { root, config, copies, input } = await manyChanges();
  const before = contents(root);
  const applyUntil = (step: number) =>
    killedAt(step, "writeChanges", `apply(${JSON.stringify(input)})`, config);

  /** The last step at which the version's files were in place but not yet final. */
  let broken = 0;
  let step = 0;
  let undone = 0;
  let after: Record<string, string> | undefined;
  for (;;) {
    const result = applyUntil(++step);
    if (result.signal !== "SIGKILL") {
      assert.deepEqual(JSON.parse(result.stdout), { ok: true, files: 4 }, result.stderr);
      break;
    }
    const wasWritten = existsSync(path.join(root, "shortcut"));
    await copies.repair(root);
    const now = contents(root);
    if (JSON.stringify(now) === JSON.stringify(before)) {
      undone += 1;
      if (wasWritten) broken = step;
      continue;
    }
    // Killed while tidying up, so the version is in.
    after ??= now;
    assert.deepEqual(now, after, `step ${step}`);
    assert.equal(now["page.txt"], "agent\n", `step ${step}`);
    assert.deepEqual(await copies.apply(input), { ok: true, files: 0 }, `step ${step}`);
    reset(root, before);
  }
  assert.ok(undone > 10, `${undone} steps were undone`);
  assert.deepEqual(contents(root), after);
  assert.deepEqual(
    [after?.["shortcut"], after?.["added/deep/file.txt"], after?.["old"]],
    ["-> page.txt", "added\n", undefined],
  );
  assert.equal(existsSync(path.join(root, ".git/page-tools-apply.json")), false);

  // The repair can be killed as well, and starts again.
  assert.ok(broken);
  for (let at = 1; ; at += 1) {
    reset(root, before);
    assert.equal(applyUntil(broken).signal, "SIGKILL");
    const repair = killedAt(at, "restore", `repair(${JSON.stringify(root)})`, config);
    await copies.repair(root);
    assert.deepEqual(contents(root), before, `repair killed at step ${at}`);
    if (repair.signal !== "SIGKILL") {
      assert.ok(at > 5, `${at} steps`);
      break;
    }
  }
});

test("an editor save at any moment of a rollback is kept", async () => {
  const { root, copies, input } = await manyChanges();
  const before = contents(root);
  const file = path.join(root, "page.txt");
  const names = ["lstat", "readlink", "rename", "link", "symlink", "mkdir", "rmdir", "rm"] as const;
  const fs = fsPromises as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = Object.fromEntries(names.map((name) => [name, fs[name]]));
  const restore = copies.restore.bind(copies);
  for (const way of ["in place", "as a new file"]) {
    for (let step = 1; ; step += 1) {
      let left = Infinity;
      for (const name of names) {
        fs[name] = async (...args) => {
          // The last file of the version cannot be written, so everything is rolled back.
          if (name === "symlink" && left === Infinity) throw new Error("no links here");
          if (--left === 0) {
            const target = way === "in place" ? file : `${file}~`;
            writeFileSync(target, "saved just now\n");
            if (target !== file) renameSync(target, file);
          }
          return real[name]?.(...args);
        };
      }
      syncBuiltinESMExports();
      copies.restore = (folder: string, journal: Parameters<ProjectCopies["restore"]>[1]) => {
        left = step;
        return restore(folder, journal);
      };
      let error: Error | undefined;
      try {
        await copies.apply(input);
      } catch (err) {
        error = err as Error;
      } finally {
        Object.assign(fs, real);
        syncBuiltinESMExports();
        copies.restore = restore;
      }
      assert.match(error?.message ?? "", /no links here|Could not restore/);
      if (left > 0) {
        assert.ok(step > 10, `${step} steps`);
        assert.deepEqual(contents(root), before);
        break;
      }
      const now = contents(root);
      assert.equal(now["page.txt"], "saved just now\n", `${way}, before step ${step}`);
      if (/Could not restore/.test(error?.message ?? "")) {
        assert.ok(Object.values(now).includes("two\n"), `the original is kept, ${way}, step ${step}`);
      }
      reset(root, before);
    }
  }
});

test("a file edited after a broken-off Apply stays, and its original is named", async () => {
  const { root, copies, input, write, read } = await manyChanges();
  const { link } = fsPromises;
  let links = 0;
  // One link claims the journal and one tries the disk. Then the Apply and its rollback break off.
  fsPromises.link = (async (...args: Parameters<typeof link>) => {
    if (++links > 2) throw new Error("no more links");
    return link(...args);
  }) as typeof link;
  const restore = copies.restore.bind(copies);
  copies.restore = async () => {
    throw new Error("killed");
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(copies.apply(input), /Could not restore all the files/);
  } finally {
    fsPromises.link = link;
    syncBuiltinESMExports();
    copies.restore = restore;
  }
  assert.equal(existsSync(path.join(root, "page.txt")), false);
  write("page.txt", "typed later\n");
  const error = await copies.apply(input).then(() => null, (err: Error) => err);
  assert.match(error?.message ?? "", /interrupted.*page\.txt/);
  assert.equal(read("page.txt"), "typed later\n");
  assert.equal(read("old/gone.txt"), "uncommitted\n", "everything else is back");
  const kept = /What they had before is in (\S+)\. /.exec(error?.message ?? "")?.[1] ?? "";
  assert.ok(Object.values(contents(kept)).includes("two\n"));
  rmSync(kept, { recursive: true });
  await assert.rejects(async () => {
    const result = await copies.apply(input);
    if (!result.ok) throw new Error(`clash in ${result.clashes.join()}`);
  }, /clash in page\.txt/);
});

test("an editor save at any moment of an Apply is kept", async () => {
  for (const way of ["in place", "as a new file", "to a file it had open"]) {
    const { root, copies, input } = await manyChanges();
    const before = contents(root);
    const file = path.join(root, "page.txt");
    const { rename } = fsPromises;
    let isSaved = false;
    fsPromises.rename = (async (from: string, to: string) => {
      if (from !== file || isSaved) return rename(from, to);
      isSaved = true;
      if (way === "in place") writeFileSync(file, "saved just now\n");
      if (way === "as a new file") {
        writeFileSync(`${file}~`, "saved just now\n");
        renameSync(`${file}~`, file);
      }
      await rename(from, to);
      if (way === "to a file it had open") writeFileSync(to, "saved just now\n");
    }) as typeof rename;
    syncBuiltinESMExports();
    try {
      await assert.rejects(copies.apply(input), /"page\.txt" changed while applying/, way);
    } finally {
      fsPromises.rename = rename;
      syncBuiltinESMExports();
    }
    assert.deepEqual(contents(root), { ...before, "page.txt": "saved just now\n" }, way);
  }
});

test("a disk without hard links is refused before any file moves", async () => {
  const { root, copies, input } = await manyChanges();
  const before = contents(root);
  const { link } = fsPromises;
  fsPromises.link = (async (from: string, to: string) => {
    if (from.includes(".page-tools-")) throw Object.assign(new Error("ENOTSUP"), { code: "ENOTSUP" });
    return link(from, to);
  }) as typeof link;
  syncBuiltinESMExports();
  try {
    await assert.rejects(copies.apply(input), /original files were restored\. ENOTSUP/);
  } finally {
    fsPromises.link = link;
    syncBuiltinESMExports();
  }
  assert.deepEqual(contents(root), before);
});

test("two browsers never apply to one project at once", async () => {
  const { root, copies, input } = await manyChanges();
  const before = contents(root);
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  const journal = path.join(root, ".git/page-tools-apply.json");
  const scratch = path.join(root, ".page-tools-other");
  try {
    writeFileSync(journal, JSON.stringify({ pid: other.pid, at: Date.now(), scratch, files: [], dirs: [] }));
    await assert.rejects(copies.apply(input), /Another browser is applying/);
    assert.deepEqual(contents(root), before);
  } finally {
    other.kill();
    await once(other, "exit");
  }
  assert.deepEqual(await copies.apply(input), { ok: true, files: 4 });
});

test("closing the browser during Apply lets it finish", async () => {
  const { root, home, input } = await manyChanges();
  const config = path.join(home, "config.json");
  writeFileSync(config, JSON.stringify({ allowedWorkspaceRoots: [home] }));
  const host = spawn(process.execPath, ["packages/page-tools-extension/native-host/host.mjs", config], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const ended = once(host, "exit");
  host.stdin.write(encodeNative({ action: "project", reqId: "1", op: "apply", input }));
  const journal = path.join(root, ".git/page-tools-apply.json");
  const deadline = Date.now() + 15_000;
  while (!existsSync(journal) && Date.now() < deadline) await delay(1);
  // Chrome closes both pipes, so the answer has nowhere to go.
  host.stdout.destroy();
  host.stdin.end();
  assert.deepEqual(await ended, [0, null]);
  assert.equal(contents(root)["page.txt"], "agent\n");
  assert.equal(existsSync(journal), false);
  assert.deepEqual(readdirSync(root).filter((name) => name.startsWith(".page-tools-")), []);
});

test("a failed checkout leaves no branch or worktree blocking a retry", async () => {
  const { root, copies, create } = fixture();
  const checkout = copies.checkout.bind(copies);
  copies.checkout = async (dir, commit) => {
    await checkout(dir, commit);
    throw new Error("checkout interrupted");
  };
  await assert.rejects(create(), /checkout interrupted/);
  assert.equal(git(root, "branch", "--list", "page-tools/*"), "");
  assert.equal(git(root, "for-each-ref", "refs/page-tools/"), "");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(".page-tools"), false);
  copies.checkout = checkout;
  const copy = await create();
  assert.equal(git(copy.path, "rev-parse", "HEAD"), copy.base);
});

test("case-only renames survive a snapshot and Apply", async () => {
  const { root, copies, create, read } = fixture();
  const copy = await create();
  renameSync(path.join(copy.path, "page.txt"), path.join(copy.path, "Page.txt"));
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);
  assert.deepEqual(await copies.apply({ folder: root, base: copy.base, to: saved.commit, candidates: [] }),
    { ok: true, files: 2 });
  assert.deepEqual(readdirSync(root).filter((name) => name.toLowerCase() === "page.txt"), ["Page.txt"]);
  assert.equal(read("Page.txt"), "two\n");
});

test("subfolder copies retry safely and cannot follow links outside the worktree", async () => {
  const { root, home, copies, create, write, read } = fixture();
  const folder = path.join(root, "data");
  mkdirSync(folder);
  write("data/page", "initial");
  await assert.rejects(create(folder), /not in the project version/);
  assert.equal(git(root, "branch", "--list", "page-tools/*"), "");
  git(root, "add", "-f", "data/page");
  const copy = await create(folder);
  assert.deepEqual(await create(folder), copy);
  assert.deepEqual(await copies.check({ folder, copy }), { cwd: copy.cwd });
  write("page", "updated", copy.cwd);
  const saved = await copies.save({ folder, copy, since: copy.base });
  assert.ok(saved);
  assert.deepEqual(await copies.apply({ folder, base: copy.base, to: saved.commit, candidates: [] }),
    { ok: true, files: 1 });
  assert.equal(read("data/page"), "updated");
  rmSync(copy.cwd, { recursive: true });
  symlinkSync(home, copy.cwd);
  await assert.rejects(copies.check({ folder, copy }), /leaves the project copy/);
  const show = () => copies.showInPreview({ folder, commands: COMMANDS, commit: undefined });
  const preview = await show();
  rmSync(preview.cwd, { recursive: true });
  symlinkSync(home, preview.cwd);
  await assert.rejects(copies.openPreview(folder), /leaves the preview copy/);
});

test("preview file copies refuse links at the destination and in source parents", async () => {
  const { home, root, write, copies, create, read } = fixture();
  const copy = await create();
  write("secret", "keep", home);
  write("env", "project");
  symlinkSync(path.join(home, "secret"), path.join(copy.path, "env"));
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);
  const show = (file: string) => copies.showInPreview({
    folder: root, commands: { ...COMMANDS, copyFiles: [file] }, commit: saved.commit,
  });
  await assert.rejects(show("env"), /leaves the preview copy/);
  assert.equal(read("secret", home), "keep");
  symlinkSync(home, path.join(root, "linked"));
  await assert.rejects(show("linked/secret"), /leaves the project/);
});

test("Git data outside approved roots is refused even for an approved linked worktree", async () => {
  const { home, root } = fixture();
  const parent = path.join(home, "approved");
  mkdirSync(parent);
  const folder = path.join(parent, "work");
  git(root, "worktree", "add", "-q", "--detach", folder);
  const copies = new ProjectCopies({ config: { allowedWorkspaceRoots: [parent] } });
  await assert.rejects(copies.create({ folder, name: "", id: "outside1" }), /approved|allowed/i);
});

test("preview reset keeps the shown version's tracked data, not an earlier seed", async () => {
  const { root, copies, write, read } = fixture();
  mkdirSync(path.join(root, "data"));
  write("data/seed", "first");
  write("data/old", "old");
  git(root, "add", "-f", "data/seed", "data/old");
  const show = () => copies.showInPreview({ folder: root, commands: COMMANDS, commit: undefined });
  const { cwd } = await show();
  const preview = await copies.openPreview(root);
  write("data/visits", "original", cwd);
  await copies.keepSeed(preview, "data");
  write("data/seed", "second");
  rmSync(path.join(root, "data/old"));
  await show();
  write("data/visits", "modified", cwd);
  await copies.restoreSeed(preview, "data");
  assert.equal(read("data/seed", cwd), "second");
  assert.equal(read("data/visits", cwd), "original");
  assert.equal(existsSync(path.join(cwd, "data/old")), false);
});

test("prepare runs once per dependency state and reset restores data before running the command", async () => {
  const { root, config, read, write } = fixture();
  const messages: { type: string; data?: { needsPrepare?: boolean; cwd?: string } }[] = [];
  const host = createNativeHostRuntime({ config, send: (msg: typeof messages[number]) => messages.push(msg) });
  const commands = {
    ...COMMANDS,
    prepare: "mkdir -p data; echo ready >data/ready",
    reset: "echo reset >data/state",
  };
  const call = async (op: string) => {
    await host.handleMessage({ action: "project", reqId: op, op, input: { folder: root, commands } });
    assert.equal(messages.at(-1)?.type, "project_result");
    return messages.at(-1)?.data;
  };
  try {
    const shown = await call("show");
    assert.ok(shown?.needsPrepare && shown.cwd);
    await call("prepare");
    assert.equal(read("data/ready", shown.cwd), "ready\n");
    assert.equal((await call("show"))?.needsPrepare, false);
    await call("launch");
    write("data/ready", "changed", shown.cwd);
    await call("reset");
    assert.equal(read("data/ready", shown.cwd), "ready\n");
    assert.equal(read("data/state", shown.cwd), "reset\n");
  } finally {
    await host.dispose();
  }
});

test("projects in one repository have their own previews, and Stop calls off a start on its way", async () => {
  const project = newProject();
  const { root } = project;
  for (const name of ["shop", "admin"]) {
    mkdirSync(path.join(root, "apps", name), { recursive: true });
    project.write(`apps/${name}/page.txt`, `${name}\n`);
    project.write(`apps/${name}/server.js`, SERVER);
  }
  const replies = new Map<string, (msg: { type: string; data?: unknown; message?: string }) => void>();
  const runtime = createNativeHostRuntime({
    config: project.config,
    send: (msg: { reqId: string; type: string }) => replies.get(msg.reqId)?.(msg),
  });
  cleanups.push(() => runtime.dispose());
  let count = 0;
  const call = (op: string, folder: string) =>
    new Promise<{ type: string; data?: unknown; message?: string }>((resolve) => {
      const reqId = `r${++count}`;
      replies.set(reqId, resolve);
      const input = { folder: path.join(root, folder), commands: COMMANDS, deadline: Date.now() + 60_000 };
      void runtime.handleMessage({ reqId, action: "project", op, input });
    });
  const origins: string[] = [];
  for (const folder of ["apps/shop", "apps/admin"]) {
    assert.equal((await call("show", folder)).type, "project_result");
    const { data, message } = await call("launch", folder);
    assert.ok(data, String(message));
    origins.push((data as { origin: string }).origin);
  }
  const pages = await Promise.all(origins.map(async (origin) => (await fetch(origin)).text()));
  assert.deepEqual(pages.map((page) => page.split("\n")[0]), ["shop", "admin"]);

  await call("stop", "apps/shop");
  const launching = call("launch", "apps/shop");
  await call("stop", "apps/shop");
  assert.match((await launching).message ?? "", /stopped/);
  await delay(300);
  await assert.rejects(fetch(origins[0] ?? ""), "nothing was started after Stop");
  assert.equal((await fetch(origins[1] ?? "")).status, 200);
});

test("a queued operation that expires does nothing", async () => {
  const { root, copies } = fixture();
  const gate = Promise.withResolvers<void>();
  const waiting = copies.exclusive(root, () => gate.promise);
  const creation = copies.create({ folder: root, name: "", id: "expired1", deadline: Date.now() + 100 });
  await delay(150);
  gate.resolve();
  await waiting;
  await assert.rejects(creation, /This took too long, so nothing was done\./);
  assert.equal(existsSync(`${root}.page-tools`), false);
  assert.equal(git(root, "branch", "--list", "page-tools/*"), "");
});

test("ports bound on all addresses are not offered to a preview", async () => {
  for (const host of ["0.0.0.0", "::"]) {
    const server = createServer();
    server.listen({ port: 0, host });
    await once(server, "listening");
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      assert.notEqual(await freePort(address.port), address.port);
    } finally {
      server.close();
    }
  }
});

test("stop still works after the preview directory is deleted, even with inherited pipes", async () => {
  const { root, config, copies } = fixture();
  const servers = new PreviewServers({ readyTimeoutMs: 5000 });
  const messages: { type: string; data?: { origin: string } }[] = [];
  const host = createNativeHostRuntime({ config, servers, send: (msg: typeof messages[number]) => messages.push(msg) });
  const { cwd } = await copies.showInPreview({ folder: root, commands: COMMANDS, commit: undefined });
  const detached = `
    const child = require("node:child_process").spawn("sleep", ["6"], { detached: true, stdio: "inherit" });
    require("node:fs").writeFileSync("child.pid", String(child.pid));
  `;
  writeFileSync(path.join(cwd, "server.js"), detached + SERVER);
  const call = (op: string) => host.handleMessage({ action: "project", reqId: op, op, input: { folder: root, commands: COMMANDS } });
  let pid: number | undefined;
  try {
    await call("launch");
    const origin = messages.at(-1)?.data?.origin;
    assert.ok(origin);
    pid = Number(readFileSync(path.join(cwd, "child.pid"), "utf8"));
    rmSync(cwd, { recursive: true, force: true });
    const started = Date.now();
    await call("stop");
    assert.ok(Date.now() - started < 3000);
    assert.equal(messages.at(-1)?.type, "project_result");
    await assert.rejects(fetch(origin));
  } finally {
    if (pid) process.kill(pid, "SIGTERM");
    await host.dispose();
  }
});

test("the host awaits both disposals and forwards project deadlines", async () => {
  const { root, config } = fixture();
  const messages: { type: string; message?: string }[] = [];
  const host = createNativeHostRuntime({ config, send: (msg: typeof messages[number]) => messages.push(msg) });
  await host.handleMessage({
    action: "project", op: "create", reqId: "expired",
    input: { folder: root, name: "", id: "expired1", deadline: Date.now() - 1 },
  });
  assert.equal(messages.at(-1)?.message, "This took too long, so nothing was done.");
  const gate = Promise.withResolvers<void>();
  host.manager.dispose = () => gate.promise;
  const disposed = host.dispose();
  assert.equal(await Promise.race([disposed.then(() => true), delay(20, false)]), false);
  gate.resolve();
  await disposed;
});

test("files flags scripts referenced in preview start, prepare and reset commands", async () => {
  const { root, copies, create, write } = fixture();
  const web = path.join(root, "web");
  mkdirSync(path.join(web, "db"), { recursive: true });
  write("web/server.js", "console.log('v1');\n");
  write("web/db/seed.py", "print(1)\n");
  write("web/reset.mjs", "console.log('reset');\n");
  write("web/app.ts", "export const x = 1;\n");
  write("web/styles.css", "body{}\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "web files");

  const copy = await create();
  write("web/styles.css", "body{color:red}\n", copy.path);
  write("web/server.js", "console.log('v2');\n", copy.path);
  write("web/db/seed.py", "print(2)\n", copy.path);
  write("web/reset.mjs", "console.log('reset2');\n", copy.path);
  write("web/app.ts", "export const x = 2;\n", copy.path);
  const saved = await copies.save({ folder: root, copy, since: copy.base });
  assert.ok(saved);

  const result = await copies.files({
    folder: root,
    base: copy.base,
    to: saved.commit,
    candidates: [],
    commands: {
      folder: "web",
      start: "node server.js",
      prepare: "python3 db/seed.py && node app",
      reset: "./reset.mjs",
    },
  });
  const byPath = new Map(
    result.files.map((f: { path: string; runs?: boolean }) => [f.path, Boolean(f.runs)]),
  );
  assert.equal(byPath.get("web/server.js"), true);
  assert.equal(byPath.get("web/db/seed.py"), true);
  assert.equal(byPath.get("web/reset.mjs"), true);
  assert.equal(byPath.get("web/app.ts"), true);
  assert.equal(byPath.get("web/styles.css"), false);
  assert.equal(result.files.at(-1)?.path, "web/styles.css", "running files sort before passive ones");
});

test("the installer rejects an incomplete allow-root option before writing config", () => {
  const { home } = fixture();
  for (const args of [["--allow-root"], ["--allow-root", "--chrome-testing"]]) {
    const result = spawnSync(process.execPath, [
      "packages/page-tools-extension/scripts/install-native-host.mjs",
      "--profile", home, "--runtime-dir", home, ...args,
    ], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--allow-root needs a folder path/);
    assert.deepEqual(readdirSync(home), ["shop"]);
  }
});
