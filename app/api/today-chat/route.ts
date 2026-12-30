import { z } from "zod";
import { database } from "@/lib/store";
import { localRequest, json, failure } from "@/lib/http";
import { sandboxMode } from "@/lib/practice-storage.mjs";
import { resolveProfileLanguage } from "@/lib/profiles";
import { languageIdSchema } from "@/lib/languages";
import {
  dayKeySchema,
  localDayKey,
  timeOfDaySchema,
} from "@/lib/today-chat-types";
import {
  getTodayChat,
  openTodayChat,
  resetTodayChat,
  resolveTodayChatPreference,
  sendTodayChatMessage,
} from "@/lib/today-chat";
import {
  cancelAndWait,
  registerActiveRun,
  TODAY_CHAT_RUN_KEY,
  withAbortSignal,
} from "@/lib/agent-abort";

export const runtime = "nodejs";

const postSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("open"),
      dayKey: dayKeySchema,
      language: languageIdSchema.optional(),
      isPremium: z.boolean().default(false),
      timeOfDay: timeOfDaySchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("send"),
      dayKey: dayKeySchema,
      message: z.string().trim().min(1).max(2000),
      language: languageIdSchema.optional(),
      isPremium: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      action: z.literal("stop"),
    })
    .strict(),
  z
    .object({
      action: z.literal("reset"),
      dayKey: dayKeySchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("resolve-preference"),
      dayKey: dayKeySchema,
      messageId: z.string().min(1),
      proposalId: z.string().min(1),
      decision: z.enum(["apply", "dismiss"]),
    })
    .strict(),
]);

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const url = new URL(req.url);
    const rawDay = url.searchParams.get("day");
    const dayKey = rawDay ? dayKeySchema.parse(rawDay) : localDayKey();
    if (sandboxMode()) {
      return json({ dayKey, messages: [], sandbox: true });
    }
    const db = await database();
    return json(await getTodayChat(db, dayKey));
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = postSchema.parse(await req.json());
    await localRequest(req);

    if (body.action === "stop") {
      const stopped = await cancelAndWait(TODAY_CHAT_RUN_KEY, 5000);
      return json({ ok: true, stopped });
    }

    if (sandboxMode()) {
      if (body.action === "reset") {
        return json({ dayKey: body.dayKey, messages: [], sandbox: true });
      }
      throw new Error(
        "Open the practice app to chat with Cue on Today. Test sessions do not modify planning or memory.",
      );
    }

    const db = await database();
    if (body.action === "reset") {
      return json(await resetTodayChat(db, body.dayKey));
    }

    if (body.action === "resolve-preference") {
      return json(
        await resolveTodayChatPreference(db, {
          dayKey: body.dayKey,
          messageId: body.messageId,
          proposalId: body.proposalId,
          decision: body.decision,
        }),
      );
    }

    const activeRun = registerActiveRun(TODAY_CHAT_RUN_KEY);
    try {
      const language = body.language ?? (await resolveProfileLanguage(db));
      if (body.action === "open") {
        return json(
          await withAbortSignal(activeRun.controller.signal, () =>
            openTodayChat(db, {
              dayKey: body.dayKey,
              language,
              isPremium: body.isPremium,
              timeOfDay: body.timeOfDay,
            }),
          ),
        );
      }
      return json(
        await withAbortSignal(activeRun.controller.signal, () =>
          sendTodayChatMessage(db, {
            dayKey: body.dayKey,
            message: body.message,
            language,
            isPremium: body.isPremium,
          }),
        ),
      );
    } finally {
      activeRun.release();
    }
  } catch (e) {
    return failure(e);
  }
}
