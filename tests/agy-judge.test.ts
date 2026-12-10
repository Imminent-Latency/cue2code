import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { AgentInterruptedError } from "../lib/agent-abort";
import {
  DEFAULT_AGY_JUDGE_MODEL,
  isAgyJudgeSpec,
  parseAgyJudgeSpec,
  runAgyStructuredJudge,
} from "../lib/agy-judge";
import { judgeOutputSchema } from "../lib/coaching-eval";

test("isAgyJudgeSpec and parseAgyJudgeSpec resolve default model and effort suffixes", () => {
  assert.equal(isAgyJudgeSpec("agy"), true);
  assert.equal(isAgyJudgeSpec("agy/gemini-4-neon-low"), true);
  assert.equal(isAgyJudgeSpec("AGY/claude-opus-5-5-low"), true);
  assert.equal(isAgyJudgeSpec("openrouter/openai/gpt-4o-mini"), false);
  assert.equal(isAgyJudgeSpec("gpt-6.2-sol"), false);
  assert.equal(isAgyJudgeSpec(""), false);

  assert.deepEqual(parseAgyJudgeSpec("agy"), {
    model: DEFAULT_AGY_JUDGE_MODEL,
    canonical: `agy/${DEFAULT_AGY_JUDGE_MODEL}`,
  });
  assert.deepEqual(parseAgyJudgeSpec("agy/gemini-4-neon-high"), {
    model: "gemini-4-neon-high",
    canonical: "agy/gemini-4-neon-high",
  });
  assert.deepEqual(parseAgyJudgeSpec("agy/claude-sonnet-5-5-medium@high"), {
    model: "claude-sonnet-5-5-medium",
    effort: "high",
    canonical: "agy/claude-sonnet-5-5-medium@high",
  });
});

function writeMockAgyScript(dir: string, bodyJs: string): string {
  const scriptPath = path.join(dir, "mock-agy");
  writeFileSync(scriptPath, `#!/usr/bin/env node\n${bodyJs}\n`, "utf8");
  chmodSync(scriptPath, 0o755);
  return scriptPath;
}

test("runAgyStructuredJudge spawns agy with isolated cwd, schema embedded in -p= without --json-schema, and parses structured_output", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-agy-test-"));
  const capturePath = path.join(dir, "capture.json");
  try {
    const mockBin = writeMockAgyScript(
      dir,
      `
      const fs = require("node:fs");
      const path = require("node:path");
      const sandboxAgentPath = path.join(process.cwd(), ".agents", "agents", "cue2code-sandbox.md");
      fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({
        argv: process.argv.slice(2),
        cwd: process.cwd(),
        cwdEntries: fs.readdirSync(process.cwd()),
        sandboxAgentText: fs.existsSync(sandboxAgentPath) ? fs.readFileSync(sandboxAgentPath, "utf8") : null,
      }));
      process.stdout.write(JSON.stringify({
        status: "SUCCESS",
        structured_output: {
          pedagogicalAltitude: 5,
          conversationalNaturalness: 4,
          evidenceGrounding: 5,
          checkCalibration: 5,
          overallScore: 5,
          rationale: "Grounded and stays at the right rung."
        },
        usage: {
          input_tokens: 1200,
          output_tokens: 45,
          thinking_tokens: 12,
          cache_read_tokens: 300,
          total_tokens: 1245
        }
      }));
      `,
    );

    const out = await runAgyStructuredJudge({
      spec: "agy/gemini-4-neon-low",
      policy: "Grade strictly.",
      payload: { learnerMessage: "sum / h", secret: "sk-1234567890abcdef" },
      schema: z.toJSONSchema(judgeOutputSchema),
      timeoutMs: 30_000,
      agyBin: mockBin,
    });

    assert.equal(out.model, "agy/gemini-4-neon-low");
    assert.equal(out.score.overallScore, 5);
    assert.equal(out.usage.totalTokens, 1245);
    assert.equal(out.usage.cacheReadTokens, 300);

    const captured = JSON.parse(readFileSync(capturePath, "utf8"));
    assert.deepEqual(captured.cwdEntries, [".agents"]);
    assert.ok(String(captured.sandboxAgentText ?? "").includes("tools: []"));
    assert.ok(captured.argv.includes("--agent"));
    assert.ok(captured.argv.includes("cue2code-sandbox"));
    assert.ok(captured.argv.includes("--sandbox"));
    assert.ok(captured.argv.includes("--model"));
    assert.ok(captured.argv.includes("gemini-4-neon-low"));
    assert.ok(captured.argv.includes("--disable-slash-commands"));
    assert.ok(captured.argv.includes("--output-format"));
    assert.ok(captured.argv.includes("json"));
    assert.equal(captured.argv.includes("--json-schema"), false);
    const promptArg = captured.argv.find((a: string) =>
      a.startsWith("-p=Grade strictly."),
    );
    assert.ok(promptArg);
    assert.ok(promptArg.includes("OUTPUT JSON SCHEMA:"));
    assert.equal(promptArg.includes('"$schema"'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runAgyStructuredJudge retries once with repair prompt when response is invalid JSON, and handles response fallback, errors, and AbortSignal", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-agy-test2-"));
  const counterPath = path.join(dir, "count.txt");
  try {
    const retryBin = writeMockAgyScript(
      dir,
      `
      const fs = require("node:fs");
      const p = ${JSON.stringify(counterPath)};
      const count = fs.existsSync(p) ? Number(fs.readFileSync(p, "utf8")) + 1 : 1;
      fs.writeFileSync(p, String(count));
      if (count === 1) {
        process.stdout.write(JSON.stringify({
          status: "SUCCESS",
          response: "Looks good!",
          usage: { input_tokens: 100, output_tokens: 5, total_tokens: 105 }
        }));
      } else {
        const hasRepair = process.argv.some((a) => a.includes("Previous attempt returned invalid JSON"));
        if (!hasRepair) process.exit(2);
        process.stdout.write(JSON.stringify({
          status: "SUCCESS",
          response: JSON.stringify({
            pedagogicalAltitude: 5,
            conversationalNaturalness: 5,
            evidenceGrounding: 5,
            checkCalibration: 5,
            overallScore: 5,
            rationale: "Repaired on retry."
          }),
          usage: { input_tokens: 200, output_tokens: 30, total_tokens: 230 }
        }));
      }
      `,
    );
    const retryOut = await runAgyStructuredJudge({
      spec: "agy/gemini-4-neon-low",
      policy: "Grade",
      payload: { hello: 1 },
      schema: z.toJSONSchema(judgeOutputSchema),
      agyBin: retryBin,
    });
    assert.equal(retryOut.score.overallScore, 5);
    assert.equal(retryOut.score.rationale, "Repaired on retry.");
    assert.equal(retryOut.usage.totalTokens, 335);
    assert.equal(readFileSync(counterPath, "utf8"), "2");

    const responseFallbackBin = writeMockAgyScript(
      dir,
      `
      process.stdout.write(JSON.stringify({
        status: "SUCCESS",
        response: "\\\`\\\`\\\`json\\n{\\"pedagogicalAltitude\\":4,\\"conversationalNaturalness\\":4,\\"evidenceGrounding\\":4,\\"checkCalibration\\":4,\\"overallScore\\":4,\\"rationale\\":\\"Solid.\\"}\\n\\\`\\\`\\\`"
      }));
      `,
    );
    const fallbackOut = await runAgyStructuredJudge({
      spec: "agy",
      policy: "Grade",
      payload: { hello: 1 },
      schema: z.toJSONSchema(judgeOutputSchema),
      agyBin: responseFallbackBin,
    });
    assert.equal(fallbackOut.model, `agy/${DEFAULT_AGY_JUDGE_MODEL}`);
    assert.equal(fallbackOut.score.overallScore, 4);

    const failBin = writeMockAgyScript(
      dir,
      `
      process.stderr.write("Bearer secret-token-value bad invocation");
      process.exit(1);
      `,
    );
    await assert.rejects(
      () =>
        runAgyStructuredJudge({
          spec: "agy",
          policy: "Grade",
          payload: { hello: 1 },
          schema: z.toJSONSchema(judgeOutputSchema),
          agyBin: failBin,
        }),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.match(msg, /agy judge failed/);
        assert.equal(msg.includes("secret-token-value"), false);
        return true;
      },
    );

    const slowBin = writeMockAgyScript(
      dir,
      `setTimeout(() => {}, 10000);`,
    );
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(
      () =>
        runAgyStructuredJudge({
          spec: "agy",
          policy: "Grade",
          payload: { hello: 1 },
          schema: z.toJSONSchema(judgeOutputSchema),
          signal: controller.signal,
          agyBin: slowBin,
        }),
      (err: unknown) => err instanceof AgentInterruptedError,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
