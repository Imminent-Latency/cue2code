import { z } from "zod";
import { agent } from "@/lib/agents";
import {
  agentFeatures,
  agentSettingsSchema,
  lowSettings,
  recommendedDefaultSettings,
  resolveAgentChoice,
  validateAgentChoice,
} from "@/lib/agent-settings";
import {
  baselineAgentModel,
  readAgentSettings,
  saveAgentSettings,
} from "@/lib/agent-settings-store";
import { collectEvalModelHints } from "@/lib/eval-model-hints";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { getPlatformContext } from "@/lib/platform/context";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const policy = getPlatformContext()?.aiConfiguration;
    if (policy?.mode === "managed") return json({ aiConfiguration: policy });
    const baselineModel = baselineAgentModel();
    const models = await agent().models();
    return json({
      settings: readAgentSettings(),
      baseline: lowSettings(baselineModel),
      recommended: recommendedDefaultSettings(models, baselineModel),
      models,
      modelHints: collectEvalModelHints(),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  try {
    await localRequest(req);
    const ctx = getPlatformContext();
    const body = await req.json();
    if (body?.action === "set-ai-preferences") {
      if (!ctx?.aiConfiguration || !ctx.saveAiPreferences) throw httpError("AI mode selection is unavailable.", 400);
      const preferences = z.object({
        mode: z.enum(["custom", "managed"]), allowManagedFallback: z.boolean(),
      }).parse(body);
      await ctx.saveAiPreferences(preferences);
      return json({ aiConfiguration: { ...ctx.aiConfiguration, ...preferences } });
    }
    if (ctx?.aiConfiguration?.mode === "managed") throw httpError("Select custom AI to configure models.", 403);
    const settings = agentSettingsSchema.parse(body);
    const models = await agent().models();
    for (const feature of agentFeatures)
      validateAgentChoice(
        resolveAgentChoice(settings, feature.role, baselineAgentModel()),
        models,
      );
    await localRequest(req);
    const saved = ctx?.saveAgentSettings
      ? await ctx.saveAgentSettings(settings)
      : saveAgentSettings(settings);
    return json({ settings: saved });
  } catch (e) {
    return failure(e);
  }
}
