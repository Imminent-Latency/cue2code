import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { z } from "zod";
import { TraceStore, traced } from "../lib/agent-traces";
import { demoProblem } from "../lib/demo";
import { OpenAiCompatRuntime } from "../lib/openai-compat-runtime";
import { upsertOpenAiCompatProvider } from "../lib/openai-compat-store";
import {
  extractPythonFences,
  fromMontyValue,
  ReflectionDraftBuilder,
  runReflectionCoachSdk,
  validateProseDelivery,
} from "../lib/reflection-coach-sdk";
import { closeNotebookPools } from "../lib/reflection-notebook";
import { reflectionOutputSchema } from "../lib/reflection";
import type { Attempt } from "../lib/types";

const U1_ID = "11111111-1111-4111-8111-111111111111";
const A1_ID = "22222222-2222-4222-8222-222222222222";
const U2_ID = "33333333-3333-4333-8333-333333333333";

function makeSdkAttempt(withFollowUp = false): Attempt {
  const mkOpen = () => ({
    status: "open" as const,
    evidence: [],
    recordingEvidence: [],
    assessment: "Pending.",
    uncertainty: "Not explained yet.",
  });
  return {
    id: "sdk-attempt-1",
    language: "java",
    problem: { ...demoProblem },
    createdAt: 1000,
    budgetMs: 600_000,
    deadline: 601_000,
    endedAt: 500_000,
    phase: "review",
    sealed: true,
    initialSource: "class Solution { int f() { return 0; } }",
    source: "class Solution { int f(int[] piles, int h) { return 4; } }",
    version: 1,
    lastSeq: 1,
    pauses: [],
    exposure: "new",
    events: [
      {
        seq: 1,
        at: 2000,
        type: "edit",
        edits: [
          {
            offset: 0,
            length: "class Solution { int f() { return 0; } }".length,
            text: "class Solution { int f(int[] piles, int h) { return 4; } }",
          },
        ],
      },
    ],
    checkpoints: [
      { seq: 1, source: "class Solution { int f(int[] piles, int h) { return 4; } }" },
    ],
    jobs: [],
    evaluations: [],
    annotations: [],
    reflection: {
      intake: {
        id: U1_ID,
        familiarity: "new",
        timeComplexity: "O(n log n)",
        spaceComplexity: "O(1)",
        intendedImplementation: "binary search over eating speed",
        submittedAt: 3000,
      },
      messages: withFollowUp
        ? [
            {
              id: U1_ID,
              role: "user",
              kind: "intake",
              text: "Intended: binary search over eating speed",
              createdAt: 3000,
            },
            {
              id: A1_ID,
              role: "assistant",
              text: "How many iterations does your binary search take?",
              createdAt: 4000,
              status: "exploring",
              checks: {
                approach: mkOpen(),
                timeComplexity: mkOpen(),
                spaceComplexity: mkOpen(),
              },
            },
            {
              id: U2_ID,
              role: "user",
              text: "We search range k so O(n log k) total time.",
              createdAt: 5000,
            },
          ]
        : [
            {
              id: U1_ID,
              role: "user",
              kind: "intake",
              text: "Intended: binary search over eating speed",
              createdAt: 3000,
            },
          ],
    },
  };
}

function withHttpServer(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>,
) {
  return new Promise<void>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        try {
          handler(req, Buffer.concat(chunks).toString("utf8"), res);
        } catch (err) {
          res.writeHead(500);
          res.end(String(err));
        }
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Missing server address"));
        return;
      }
      const prevDirect = process.env.C2C_LOCAL_LLM_DIRECT;
      process.env.C2C_LOCAL_LLM_DIRECT = "1";
      run(`http://127.0.0.1:${addr.port}/v1`)
        .then(resolve, reject)
        .finally(() => {
          if (prevDirect === undefined) delete process.env.C2C_LOCAL_LLM_DIRECT;
          else process.env.C2C_LOCAL_LLM_DIRECT = prevDirect;
          server.close();
        });
    });
  });
}

test.after(async () => {
  await closeNotebookPools();
});

test("extractPythonFences extracts multi-fence blocks and fromMontyValue converts Maps/Sets", () => {
  const md = [
    "First I'll check the diff:",
    "```python\nx = 1\nprint(x)\n```",
    "Then update:",
    "```py\ny = x + 2\n```",
  ].join("\n");
  assert.deepEqual(extractPythonFences(md), ["x = 1\nprint(x)", "y = x + 2"]);
  const m = new Map<string, unknown>([
    ["a", new Map([["nested", new Set([1, 2])]])],
  ]);
  assert.deepEqual(fromMontyValue(m), { a: { nested: [1, 2] } });
});

test("ReflectionDraftBuilder enforces citations, follow-up transition rules, atomic commit lock, and bank IDs", () => {
  const attempt = makeSdkAttempt(true);
  const turnSchema = reflectionOutputSchema.extend({
    askedQuestionIds: z.array(z.enum(["q1"])).max(1),
    surfacedQuestionIds: z.array(z.enum(["q1"])).max(1),
  });
  const builder = new ReflectionDraftBuilder(
    attempt,
    undefined,
    ["q1"],
    ["q1"],
    turnSchema,
    () => undefined,
  );

  // Cite by alias U1, -1 (U2), and reject missing quote with preview
  const c1 = builder.cite("U1", "binary search over eating speed");
  assert.equal(c1.messageId, U1_ID);
  const c2 = builder.cite(-1, "O(n log k) total time");
  assert.equal(c2.messageId, U2_ID);
  assert.throws(
    () => builder.cite("U1", "nonexistent text"),
    /Actual message text/,
  );

  // Follow-up rule: cannot upgrade approach to 'explained' citing ONLY old U1 without correct_prior_assessment
  assert.throws(
    () =>
      builder.setCheck({
        topic: "approach",
        status: "explained",
        assessment: "Explained",
        evidence: [c1],
        recording_evidence: [1],
      }),
    /correct_prior_assessment/,
  );
  // correct_prior_assessment succeeds and logs correction
  builder.correctPriorAssessment({
    topic: "approach",
    status: "explained",
    assessment: "Missed earlier intake quote.",
    evidence: [c1],
    recording_evidence: [1],
  });
  assert.equal(builder.correctionsLogged.length, 1);

  // timeComplexity citing new turn U2 succeeds normally
  builder.setCheck({
    topic: "timeComplexity",
    status: "explained",
    assessment: "Learner stated O(n log k).",
    evidence: [c2],
    recording_evidence: [1],
  });
  builder.setCheck({
    topic: "spaceComplexity",
    status: "inferred",
    assessment: "O(1) primitives in code.",
    recording_evidence: [1],
  });
  builder.setStatus("exploring");
  builder.setSelection({ asked: ["q1"], surfaced: ["q1"], note: "Asked q1." });
  builder.setEvaluation({
    summary: "Solid complexity explanation.",
    strengths: [
      {
        skill: "Complexity Analysis",
        observation: "Connects search range to log factor.",
        evidence: [1],
        learnerEvidence: [c2],
      },
      "Concise invariant framing.",
    ],
    gaps: ["Minor boundary check on low/high initialization."],
  });
  const sRes = builder.addStrength({
    skill: "Code structure",
    observation: "Clean helper loop.",
    evidence: [1],
  });
  assert.equal(sRes.count, 3);
  const gRes = builder.addGap({
    skill: "Edge cases",
    observation: "Check single-pile case.",
    evidence: [1],
  });
  assert.equal(gRes.count, 2);

  const okCommit = builder.commitAnalysis();
  assert.equal(okCommit.ok, true);
  assert.equal("strengths" in (builder.getCommittedDraft()?.evaluation ?? {}), false);
  assert.equal("gaps" in (builder.getCommittedDraft()?.evaluation ?? {}), false);
  assert.equal("summary" in (builder.getCommittedDraft()?.evaluation ?? {}), false);
  assert.equal("moments" in (builder.getCommittedDraft()?.evaluation ?? {}), false);
  assert.equal("exercise" in (builder.getCommittedDraft()?.evaluation ?? {}), false);
  // Post-commit lock rejects further mutators until reopenCommit
  assert.throws(() => builder.setStatus("ready"), /locked/);
  builder.reopenCommit();
  builder.addApproach({
    id: "bs-1",
    label: "Binary search",
    origin: "recorded",
    observation: "Binary search over eating speed.",
    start_seq: 1,
    end_seq: 1,
  });
  builder.setStatus("ready");
  assert.equal(builder.commitAnalysis().ok, true);

  // Ergonomic guards: recorded approach must anchor non-zero seq, finding needs evidence, setDevelopment merges safely
  builder.reopenCommit();
  assert.throws(
    () =>
      builder.addApproach({
        id: "bs-0",
        label: "Zero seq trap",
        origin: "recorded",
        observation: "Should fail without non-zero seq.",
      }),
    /non-zero edit seq/i,
  );
  builder.addApproach({
    approach_id: "bs-alias",
    name: "Aliased Binary Search",
    description: "Uses kwarg aliases and integer evidence seq.",
    origin: "recorded",
    evidence: [1],
  });
  assert.throws(
    () =>
      builder.setEvaluation({
        strengths: [{ skill: "Binary search", observation: "No evidence.", evidence: [] }],
      }),
    /requires non-empty evidence/i,
  );
  builder.setDevelopment({ baselineApproachId: "bs-alias" });
  builder.addApproach({
    id: "bs-alias-2",
    label: "Follow-up",
    observation: "Merges cleanly after partial set_development.",
    start_seq: 1,
    end_seq: 1,
  });
  assert.equal(builder.commitAnalysis().ok, true);
});

test("validateProseDelivery rejects Phase-2 python fences, worksheet headers, and questions when ready", () => {
  assert.match(
    validateProseDelivery("```python\nprint(1)\n```\nHere is my reply.", "exploring") ?? "",
    /Python code blocks/i,
  );
  assert.match(
    validateProseDelivery("**Question:** Why O(n)?", "exploring") ?? "",
    /worksheet header/i,
  );
  assert.match(
    validateProseDelivery("Nice summary. What about edge cases?", "ready") ?? "",
    /status is 'ready'/,
  );
  assert.equal(
    validateProseDelivery("You clearly explained binary search and its O(n log k) cost.", "ready"),
    null,
  );
});

test("runReflectionCoachSdk executes Monty cells, atomic rollback, except ValueError, Phase-2 checks, and 2-pass audit repair", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-sdk-e2e-"));
  const provFile = path.join(dir, "providers.json");
  const prevEnv = process.env.C2C_OPENAI_PROVIDERS_FILE;
  process.env.C2C_OPENAI_PROVIDERS_FILE = provFile;

  const attempt = makeSdkAttempt(false);
  const turnSchema = reflectionOutputSchema.extend({
    askedQuestionIds: z.array(z.string()).max(0),
    surfacedQuestionIds: z.array(z.string()).max(0),
  });
  const requests: any[] = [];
  let auditCalls = 0;

  try {
    await withHttpServer(
      (_req, bodyText, res) => {
        const body = JSON.parse(bodyText);
        requests.push(body);
        const turnNum = requests.length;
        // Verify HTTP REPL never attaches native tools or json_schema response_format
        assert.equal(body.tools, undefined);
        assert.equal(body.response_format, undefined);

        let replyText = "";
        if (turnNum === 1) {
          // Host call succeeds (replay(last_seq)) followed by Python AttributeError ->
          // must report real Python traceback (NEVER "snapshot has already been resumed") & roll back!
          replyText = [
            "Checking code diff first:",
            "```python",
            'set_evaluation(summary="POISONED_UNCOMMITTED")',
            "d = replay(last_seq)",
            "print(d.splitlines())",
            "```",
          ].join("\n");
        } else if (turnNum === 2) {
          // Verify turn 1 prompt got real Python error (not snapshot-already-resumed) & rolled back
          const lastUserMsg = String(body.messages?.[body.messages.length - 1]?.content ?? "");
          assert.doesNotMatch(lastUserMsg, /snapshot has already been resumed/i);
          assert.match(lastUserMsg, /splitlines|AttributeError/i);
          // Verify POISONED_UNCOMMITTED rolled back, test except ValueError + multi-fence stopping on commit
          replyText = [
            "```python",
            "assert draft_summary()['summaryLen'] == 0",
            "try:",
            '    add_tech_claim("fake", [])',
            "except ValueError as e:",
            '    print("CAUGHT:", str(e)[:25])',
            "try:",
            '    read_doc("UnknownJavaTarget")',
            "except ValueError as e:",
            '    print("CAUGHT_DOC:", str(e)[:25])',
            'c1 = cite("U1", "binary search over eating speed")',
            'set_check("approach", "explained", "Stated binary search.", evidence=[c1], recording_evidence=[1])',
            'set_check("timeComplexity", "open", "Need bound.", uncertainty="No bound explained yet.")',
            'set_check("spaceComplexity", "inferred", "Only scalar vars.", recording_evidence=[1])',
            'set_focus(make_focus(1, 1, "Final source"))',
            'set_evaluation(summary="Initial summary.", strengths=["Binary search skeleton."], gaps=[], moments=[])',
            'set_status("exploring")',
            "print(commit_analysis())",
            "```",
            "```python",
            "raise RuntimeError('Should not run after commit_analysis succeeds!')",
            "```",
          ].join("\n");
        } else if (turnNum === 3) {
          // Phase 2 violation (**Question:** header) -> must nudge rewrite
          replyText = "You outlined binary search cleanly. **Question:** How fast is one check?";
        } else if (turnNum === 4) {
          // Valid Phase 2 prose -> triggers Auditor Pass 1 (which rejects)
          replyText = "You set up a binary search over eating speed in your draft. What determines how many checks that search runs?";
        } else if (turnNum === 5) {
          // Audit repair Phase 1 patch + re-commit
          replyText = [
            "```python",
            'set_selection(asked=[], surfaced=[], note="Grounded focus after audit repair.")',
            'set_evaluation(summary="Grounded summary after audit repair.", strengths=["Binary search structure."], gaps=[], moments=[])',
            "print(commit_analysis())",
            "```",
          ].join("\n");
        } else {
          // Audit repair Phase 2 -> triggers Auditor Pass 2 (approves)
          replyText = "You outlined binary search over candidate speeds cleanly. Walking through the outer loop, how many speed values will it test?";
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: replyText } }],
            usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 },
          }),
        );
      },
      async (baseUrl) => {
        upsertOpenAiCompatProvider(
          {
            id: "ollama-cloud",
            name: "Ollama Cloud",
            baseUrl,
            apiKey: "sk-sdk-test",
            enabled: true,
          },
          provFile,
        );
        const runtime = new OpenAiCompatRuntime();
        const traceStore = await TraceStore.open(":memory:");
        try {
          const out = await traced(
          { role: "coaching-eval", kind: "workflow", mode: "test" },
          async (trace) =>
            runReflectionCoachSdk({
              attempt,
              choice: { model: "openai-compat/ollama-cloud/beam", effort: "low" },
              language: "java",
              coachInstructions: "Be concise.",
              coachInput: {
                stage: "conversation",
                conversation: [{ alias: "U1", id: U1_ID, role: "user", text: "Intended: binary search over eating speed" }],
              },
              allQuestionIds: [],
              verifiedQuestionIds: [],
              questionReview: {
                version: "question-evidence-1",
                revision: 1,
                inputHash: "h",
                recordingHash: "r",
                throughMessageIds: [U1_ID],
                createdAt: 1,
                model: "m",
                effort: "low",
                coverageComplete: true,
                coverage: [],
                limitations: [],
                questions: [],
              },
              inheritedSources: [],
              previousDevelopment: undefined,
              turnOutputSchema: turnSchema,
              rawOutputJsonSchema: z.toJSONSchema(turnSchema),
              runtime,
              auditChoice: { model: "gpt-6.2-sol", effort: "low" },
              timeoutMs: 30_000,
              finalAuditAllowanceMs: 5_000,
              searchTechnicalFn: async () => ({ results: [] }),
              auditRunner: async () => {
                auditCalls++;
                return {
                  value:
                    auditCalls === 1
                      ? {
                          ok: false,
                          issues: [
                            {
                              kind: "unsupported-interpretation",
                              domain: "learner",
                              message: "Refine summary wording.",
                              sequences: [],
                            },
                          ],
                        }
                      : { ok: true, issues: [] },
                  traceId: `aud-${auditCalls}`,
                };
              },
              trace,
            }),
          traceStore,
        );

        assert.equal(requests.length, 6);
        assert.equal(auditCalls, 2);
        assert.deepEqual(out.research?.audit, { passes: 2, revised: true });
        assert.equal(out.value.coachingSelectionNote, "Grounded focus after audit repair.");
        assert.equal("summary" in out.value.evaluation, false);
        assert.match(out.value.message, /how many speed values will it test\?/);
        } finally {
          await traceStore.close();
        }
      },
    );
  } finally {
    if (prevEnv === undefined) delete process.env.C2C_OPENAI_PROVIDERS_FILE;
    else process.env.C2C_OPENAI_PROVIDERS_FILE = prevEnv;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runReflectionCoachSdk stall detector aborts 2+ trivial no-op Python loops cleanly", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-sdk-stall-"));
  const provFile = path.join(dir, "providers.json");
  const prevEnv = process.env.C2C_OPENAI_PROVIDERS_FILE;
  process.env.C2C_OPENAI_PROVIDERS_FILE = provFile;

  const attempt = makeSdkAttempt(false);
  const turnSchema = reflectionOutputSchema.extend({
    askedQuestionIds: z.array(z.string()).max(0),
    surfacedQuestionIds: z.array(z.string()).max(0),
  });

  try {
    await withHttpServer(
      (_req, _bodyText, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "```python\npass\n```" } }],
          }),
        );
      },
      async (baseUrl) => {
        upsertOpenAiCompatProvider(
          {
            id: "ollama-cloud",
            name: "Ollama Cloud",
            baseUrl,
            apiKey: "sk-sdk-stall",
            enabled: true,
          },
          provFile,
        );
        const runtime = new OpenAiCompatRuntime();
        await assert.rejects(
          () =>
            runReflectionCoachSdk({
              attempt,
              choice: { model: "openai-compat/ollama-cloud/beam", effort: "low" },
              language: "java",
              coachInstructions: "Be concise.",
              coachInput: { stage: "conversation", conversation: [] },
              allQuestionIds: [],
              verifiedQuestionIds: [],
              questionReview: {},
              inheritedSources: [],
              previousDevelopment: undefined,
              turnOutputSchema: turnSchema,
              rawOutputJsonSchema: z.toJSONSchema(turnSchema),
              runtime,
              auditChoice: { model: "gpt-6.2-sol", effort: "low" },
              timeoutMs: 15_000,
              finalAuditAllowanceMs: 0,
              searchTechnicalFn: async () => ({ results: [] }),
              auditRunner: async () => ({ value: { ok: true, issues: [] } }),
            }),
          /stalled/i,
        );
      },
    );
  } finally {
    if (prevEnv === undefined) delete process.env.C2C_OPENAI_PROVIDERS_FILE;
    else process.env.C2C_OPENAI_PROVIDERS_FILE = prevEnv;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openTextReplSession unwraps unexpected run_notebook tool_calls into fenced python when content is empty", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-sdk-repl-tc-"));
  const provFile = path.join(dir, "providers.json");
  const prevEnv = process.env.C2C_OPENAI_PROVIDERS_FILE;
  process.env.C2C_OPENAI_PROVIDERS_FILE = provFile;

  try {
    await withHttpServer(
      (_req, _bodyText, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: "",
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: {
                        name: "run_notebook",
                        arguments: JSON.stringify({ code: "print(2 + 2)" }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
        );
      },
      async (baseUrl) => {
        upsertOpenAiCompatProvider(
          {
            id: "ollama-cloud",
            name: "Ollama Cloud",
            baseUrl,
            apiKey: "sk-sdk-repl",
            enabled: true,
          },
          provFile,
        );
        const runtime = new OpenAiCompatRuntime();
        const repl = await runtime.openTextReplSession({
          modelId: "openai-compat/ollama-cloud/beam",
          effort: "low",
          baseInstructions: "Test",
        });
        try {
          const reply = await repl.sendMessage("PHASE 1", { timeoutMs: 5_000 });
          assert.deepEqual(extractPythonFences(reply.text), ["print(2 + 2)"]);
        } finally {
          repl.dispose();
        }
      },
    );
  } finally {
    if (prevEnv === undefined) delete process.env.C2C_OPENAI_PROVIDERS_FILE;
    else process.env.C2C_OPENAI_PROVIDERS_FILE = prevEnv;
    rmSync(dir, { recursive: true, force: true });
  }
});
