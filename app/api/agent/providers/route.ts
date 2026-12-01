import { z } from "zod";
import { agent } from "@/lib/agents";
import { failure, json, localRequest } from "@/lib/http";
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
    localRequest(req);
    return json({
      providers: readOpenAiCompatProviders().map(toPublicOpenAiCompatProvider),
    });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    localRequest(req);
    const body = postBodySchema.parse(await req.json());
    if (body.action === "save") {
      const saved = upsertOpenAiCompatProvider(body.provider);
      agent().openaiCompat.clearCache();
      return json({
        provider: toPublicOpenAiCompatProvider(saved),
        providers: readOpenAiCompatProviders().map(toPublicOpenAiCompatProvider),
      });
    }
    if (body.action === "delete") {
      deleteOpenAiCompatProvider(body.id);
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
