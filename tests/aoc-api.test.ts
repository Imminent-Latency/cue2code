import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GET as getAoc, POST as postAoc } from "../app/api/aoc/route";
import { GET as getAocDay } from "../app/api/aoc/day/[day]/route";
import { POST as postAocRun } from "../app/api/aoc/run/route";
import { findJavaToolchain } from "../lib/aoc-runner";

process.env.DUO_DATABASE = ":memory:";
process.env.DUO_AOC_DATABASE = ":memory:";

const localHeaders = {
  host: "127.0.0.1:4318",
  origin: "http://127.0.0.1:4318",
  "content-type": "application/json",
};

function makeReq(url: string, body?: unknown) {
  return new Request(url, {
    method: body ? "POST" : "GET",
    headers: localHeaders,
    body: body ? JSON.stringify(body) : undefined,
  });
}

test("AoC API routes enforce localRequest, manage real per-day project dirs + subfolders, and stream terminal runs", async () => {
  const badOrigin = new Request("http://127.0.0.1:4318/api/aoc", {
    method: "POST",
    headers: {
      host: "127.0.0.1:4318",
      origin: "https://evil.example",
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "save-input", day: 1, input: "x", source: "manual" }),
  });
  const badRes = await postAoc(badOrigin);
  assert.equal(badRes.status, 400);

  const initRes = await getAoc(makeReq("http://127.0.0.1:4318/api/aoc"));
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.year, 2026);
  assert.equal(initJson.calendar.totalDays, 12);

  const dayRes = await getAocDay(
    makeReq("http://127.0.0.1:4318/api/aoc/day/1"),
    { params: Promise.resolve({ day: "1" }) },
  );
  assert.equal(dayRes.status, 200);
  const dayJson = await dayRes.json();
  assert.equal(dayJson.day.day, 1);
  assert.match(dayJson.starters.java, /public static void main/);
  assert.ok(dayJson.projects.java.rootDir);
  assert.ok(dayJson.projects.java.files["src/Main.java"]);
  assert.equal(dayJson.projects.java.files["input.txt"], "");
  assert.ok(dayJson.projects.cpp.files["src/main.cpp"]);
  assert.equal(dayJson.projects.cpp.files["input.txt"], "");

  // Nested subfolder and file CRUD endpoints
  const mkFolderRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-create-folder",
      day: 1,
      language: "java",
      path: "src/utils/math",
    }),
  );
  assert.equal(mkFolderRes.status, 200);
  const mkFolderJson = await mkFolderRes.json();
  assert.ok(mkFolderJson.project.folders.includes("src/utils"));
  assert.ok(mkFolderJson.project.folders.includes("src/utils/math"));

  const mkFileRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-create-file",
      day: 1,
      language: "java",
      path: "src/utils/Helper.java",
    }),
  );
  assert.equal(mkFileRes.status, 200);
  const mkFileJson = await mkFileRes.json();
  assert.match(mkFileJson.project.files["src/utils/Helper.java"], /package utils;/);

  const renameRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-rename",
      day: 1,
      language: "java",
      oldPath: "src/utils/Helper.java",
      newPath: "src/utils/MathHelper.java",
    }),
  );
  assert.equal(renameRes.status, 200);
  const renamedJson = await renameRes.json();
  assert.ok(renamedJson.project.files["src/utils/MathHelper.java"]);
  assert.equal(renamedJson.project.files["src/utils/Helper.java"], undefined);

  const delRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-delete",
      day: 1,
      language: "java",
      path: "src/utils",
    }),
  );
  assert.equal(delRes.status, 200);
  assert.equal((await delRes.json()).project.files["src/utils/MathHelper.java"], undefined);

  const saveInputRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "save-input",
      day: 1,
      input: "10\n20\n",
      source: "manual",
    }),
  );
  assert.equal(saveInputRes.status, 200);
  const saveInputJson = await saveInputRes.json();
  assert.equal(saveInputJson.day.puzzleInput, "10\n20\n");
  assert.equal(saveInputJson.projects.java.files["input.txt"], "10\n20\n");

  const saveSubRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "record-submission",
      day: 1,
      submission: {
        part: 1,
        answer: "30",
        verdict: "correct",
        message: "That's the right answer!",
      },
    }),
  );
  assert.equal(saveSubRes.status, 200);
  const savedSubDay = (await saveSubRes.json()).day;
  assert.equal(savedSubDay.stars, 1);
  assert.equal(savedSubDay.activePart, 2);

  if (findJavaToolchain().available) {
    await postAoc(
      makeReq("http://127.0.0.1:4318/api/aoc", {
        action: "fs-write",
        day: 1,
        language: "java",
        path: "src/Main.java",
        content: `import java.nio.file.*;
public class Main {
    public static void main(String[] args) throws Exception {
        long sum = Files.readAllLines(Path.of("input.txt")).stream()
            .filter(s -> !s.isBlank()).mapToLong(Long::parseLong).sum();
        System.out.println("sum=" + sum);
        System.out.println(sum);
    }
}
`,
      }),
    );

    const runRes = await postAocRun(
      makeReq("http://127.0.0.1:4318/api/aoc/run", {
        action: "run-terminal",
        runId: "api-term-run-1",
        day: 1,
        part: 1,
        language: "java",
        entryPath: "src/Main.java",
      }),
    );
    assert.equal(runRes.status, 200);
    const bodyText = await runRes.text();
    const events = bodyText
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.ok(events.some((e) => e.type === "status" && e.phase === "compiling"));
    assert.ok(events.some((e) => e.type === "stdout" && e.chunk.includes("sum=30")));
    const doneEv = events.find((e) => e.type === "done");
    assert.ok(doneEv);
    assert.equal(doneEv.result.status, "ok");
    assert.equal(doneEv.result.answer, "30");
    assert.equal(doneEv.day.runs.length, 1);
  }
});

test("AocWorkbench mounts inside WorkbenchShell (assessment-content > assessment-workbench) and styles terminal panes cleanly", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const workbench = readFileSync(
    path.join(root, "components", "aoc-workbench.tsx"),
    "utf8",
  );
  const shell = readFileSync(
    path.join(root, "components", "workbench", "workbench-shell.tsx"),
    "utf8",
  );
  const tree = readFileSync(
    path.join(root, "components", "aoc-file-tree.tsx"),
    "utf8",
  );
  const css = readFileSync(path.join(root, "app", "globals.css"), "utf8");

  assert.match(workbench, /<WorkbenchShell[\s\S]*className="aoc-workbench"/);
  assert.match(
    shell,
    /className="assessment-content"[\s\S]*"assessment-workbench wb-workbench"/,
  );
  assert.match(tree, /New subfolder in /);
  assert.match(css, /\.aoc-terminal-screen\s*\{/);
  assert.match(
    css,
    /\.aoc-workbench \.pane-title\s*\{[^}]*justify-content:\s*space-between;/,
  );
});
