import { z } from "zod";
import { agent } from "@/lib/agents";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { getPlatformContext } from "@/lib/platform/context";
import {
  deleteOpenAiCompatProvider,
  openAiCompatProviderInputSchema,
  readOpenAiCompatProviders,
  toPublicOpenAiCompatProvider,
  upsertOpenAiCompatProvider,
} from "@/lib/openai-compat-store";

export const runtime = "nodejs";

const postBodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    provider: openAiCompatProviderInputSchema,
  }),
  z.object({
    action: z.literal("delete"),
    id: z.string().trim().min(1).max(48),
  }),
  z.object({
    action: z.literal("test"),
    id: z.string().trim().min(1).max(48),
  }),
]);

export async function GET(req: Request) {
  try {
    await localRequest(req);
    if (getPlatformContext()?.aiConfiguration?.mode === "managed") return json({ providers: [] });
    return json({
      providers: readOpenAiCompatProviders().map(toPublicOpenAiCompatProvider),
    });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = postBodySchema.parse(await req.json());
    const ctx = getPlatformContext();
    if (ctx?.aiConfiguration?.mode === "managed") throw httpError("Select custom AI to configure providers.", 403);
    if (body.action === "save") {
      const saved = ctx?.upsertOpenAiCompatProvider
        ? await ctx.upsertOpenAiCompatProvider(body.provider)
        : upsertOpenAiCompatProvider(body.provider);
      agent().openaiCompat.clearCache();
      return json({
        provider: toPublicOpenAiCompatProvider(saved),
        providers: readOpenAiCompatProviders().map(toPublicOpenAiCompatProvider),
      });
    }
    if (body.action === "delete") {
      if (ctx?.deleteOpenAiCompatProvider) {
        await ctx.deleteOpenAiCompatProvider(body.id);
      } else {
        deleteOpenAiCompatProvider(body.id);
      }
      agent().openaiCompat.clearCache();
      return json({
        providers: readOpenAiCompatProviders().map(toPublicOpenAiCompatProvider),
      });
    }
    const result = await agent().openaiCompat.testProvider(body.id);
    return json(result);
  } catch (e) {
    return failure(e);
  }
}
