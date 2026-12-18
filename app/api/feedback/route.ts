import { mkdtemp, open, rm, type FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { z } from "zod";
import { AiFeedbackStore } from "@/lib/ai-feedback";
import {
  aiFeedbackTargetSchema,
  feedbackInteractionKinds,
  feedbackSentiments,
  feedbackSubjectKey,
} from "@/lib/ai-feedback-types";
import { failure, json, localRequest } from "@/lib/http";

export const runtime = "nodejs";

async function openExportSpool(): Promise<FileHandle> {
  const home = await mkdtemp(path.join(os.tmpdir(), "cue2code-feedback-"));
  let file: FileHandle | undefined;
  try {
    file = await open(path.join(home, "export.jsonl"), "wx+", 0o600);
    // The open descriptor keeps the spool readable after unlinking its path.
    await rm(home, { recursive: true, force: true });
    return file;
  } catch (error) {
    await file?.close();
    await rm(home, { recursive: true, force: true });
    throw error;
  }
}

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const params = Object.fromEntries(new URL(req.url).searchParams);
    const q = z
      .object({
        id: z.string().uuid().optional(),
        attemptId: z.string().uuid().optional(),
        subjectKeys: z.string().max(8000).optional(),
        kind: z.enum(feedbackInteractionKinds).optional(),
        sentiment: z.enum(feedbackSentiments).optional(),
        format: z.enum(["json", "jsonl"]).optional(),
        offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
      })
      .parse(params);

    const feedback = await AiFeedbackStore.open();

    if (q.id) {
      return json(await feedback.get(q.id));
    }

    if (q.format === "jsonl") {
      const file = await openExportSpool();
      try {
        let first = true;
        await feedback.writeJsonl({ kind: q.kind, sentiment: q.sentiment }, async (line) => {
          req.signal.throwIfAborted();
          await file.writeFile(first ? line : `\n${line}`);
          first = false;
        });
        const body = Readable.toWeb(file.createReadStream({ start: 0, autoClose: true }));
        return new Response(body as ReadableStream<Uint8Array>, {
          status: 200,
          headers: {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Content-Disposition":
              'attachment; filename="cue2code-ai-feedback.jsonl"',
            "Cache-Control": "no-store",
          },
        });
      } catch (error) {
        await file.close();
        throw error;
      }
    }

    if (q.subjectKeys) {
      const keys = q.subjectKeys
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      return json({ bySubjectKey: await feedback.forSubjectKeys(keys) });
    }

    if (q.attemptId && !q.kind && !q.sentiment) {
      return json({ items: await feedback.forAttempt(q.attemptId) });
    }

    return json(
      await feedback.list({
        kind: q.kind,
        sentiment: q.sentiment,
        attemptId: q.attemptId,
        offset: q.offset,
      }),
    );
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = await req.json();
    const feedback = await AiFeedbackStore.open();
    if (body?.action === "upsert") {
      return json({ item: await feedback.upsert(body.feedback) });
    }
    if (body?.action === "delete") {
      const parsed = z
        .union([
          z.object({
            action: z.literal("delete"),
            subjectKey: z.string().min(1).max(300),
          }),
          z.object({
            action: z.literal("delete"),
            target: aiFeedbackTargetSchema,
          }),
        ])
        .parse(body);
      const subjectKey =
        "subjectKey" in parsed
          ? parsed.subjectKey
          : feedbackSubjectKey(parsed.target);
      return json(await feedback.deleteBySubjectKey(subjectKey));
    }
    throw new Error("Choose a supported feedback action.");
  } catch (e) {
    return failure(e);
  }
}
