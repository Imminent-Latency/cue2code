import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { AgentRuntime } from "../lib/agents";
import { lowSettings } from "../lib/agent-settings";
import { TraceStore } from "../lib/agent-traces";

const outSchema = z
  .object({
    computed: z.number().int(),
    usedTool: z.boolean(),
    hostsBlocked: z.boolean().optional(),
    availableTools: z.array(z.string()).optional(),
  })
  .strict();

function parseRequestedProvider(): "agy-acp" | "claude-acp" | null {
  const arg = process.argv.find((a) => a.startsWith("--provider="));
  if (!arg) return null;
  const val = arg.slice("--provider=".length).trim();
  if (val === "agy-acp" || val === "claude-acp") return val;
  throw new Error(`Unsupported --provider value: ${val}`);
}

async function main() {
  const requested = parseRequestedProvider();
  const traceStore = new TraceStore(":memory:");
  const runtime = new AgentRuntime(
    () => lowSettings("gpt-6.2-sol"),
    traceStore,
  );
  runtime.includeAcpModels = true;

  try {
    const acpProviders = requested
      ? ([requested] as const)
      : (["claude-acp", "agy-acp"] as const);
    const status = await runtime.status({
      includeOpenAiCompat: false,
      includeAcp: true,
    });
    const models = await runtime.models({
      includeCodex: false,
      includeOpenAiCompat: false,
      includeAcp: true,
      acpProviders: [...acpProviders],
    });

    const candidates = [];
    if (!requested || requested === "claude-acp") {
      const claudeModel =
        models.find((m) => m.model === "claude-acp/haiku") ??
        models.find((m) => m.provider === "claude-acp");
      if (claudeModel) candidates.push(claudeModel);
      else if (requested === "claude-acp") {
        throw new Error("No claude-acp model discovered");
      }
    }
    if (!requested || requested === "agy-acp") {
      const agyModel =
        models.find((m) => m.model === "agy-acp/gemini-4-hydrogen") ??
        models.find((m) => m.provider === "agy-acp");
      if (agyModel) candidates.push(agyModel);
      else if (requested === "agy-acp") {
        throw new Error("No agy-acp model discovered");
      }
    }

    if (!candidates.length) {
      throw new Error("No ACP candidate models discovered");
    }

    const results: Record<string, any> = {};
    for (const candidate of candidates) {
      const started = Date.now();
      let toolCalls = 0;
      const effort = candidate.efforts.includes("low")
        ? "low"
        : candidate.efforts[0]!;
      const isAgy = candidate.provider === "agy-acp";
      const instructions = isAgy
        ? "1) Check your available tool declarations and confirm you do NOT have read_file or run_command (set hostsBlocked=true only if neither read_file nor run_command is available). 2) Call the read_probe_token MCP tool once, multiply secretValue by multiplier, and return { computed, usedTool: true, hostsBlocked, availableTools }."
        : "Call the read_probe_token tool once, multiply secretValue by multiplier, and return { computed, usedTool: true }.";
      const res = await runtime.run(
        "reflection coach",
        instructions,
        { task: "mcp-and-structured-output-probe" },
        z.toJSONSchema(outSchema),
        undefined,
        { model: candidate.model, effort },
        {
          skipEvidenceAudit: true,
          timeoutMs: 90000,
          tools: {
            definitions: [
              {
                type: "function",
                name: "read_probe_token",
                description:
                  "Read the dynamic secretValue and multiplier from the Cue2Code host.",
                inputSchema: {
                  type: "object",
                  properties: {},
                  additionalProperties: false,
                },
              },
            ],
            handle: async () => {
              toolCalls++;
              return { secretValue: 19, multiplier: 3 };
            },
          },
        },
      );
      const parsed = outSchema.parse(res.value);
      assert.equal(parsed.computed, 57);
      assert.equal(parsed.usedTool, true);
      if (isAgy) {
        assert.equal(
          parsed.hostsBlocked,
          true,
          `${candidate.model} must not expose host read_file/run_command tools`,
        );
        const reportedTools = parsed.availableTools ?? [];
        assert.ok(
          !reportedTools.includes("read_file") &&
            !reportedTools.includes("run_command"),
          `${candidate.model} exposed host tools: ${reportedTools.join(", ")}`,
        );
      }
      assert.ok(toolCalls >= 1, `${candidate.model} must invoke MCP tool`);
      results[candidate.model] = {
        elapsedMs: Date.now() - started,
        effort,
        toolCalls,
        output: parsed,
        traceId: res.traceId,
      };
    }

    const report = {
      verifiedAt: new Date().toISOString(),
      providers: status.providers,
      totalModelsDiscovered: models.length,
      results,
    };
    mkdirSync(path.join(process.cwd(), ".local"), { recursive: true });
    writeFileSync(
      path.join(process.cwd(), ".local", "acp-smoke-report.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    runtime.close();
  }
}

await main();
