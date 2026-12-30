import { randomUUID } from "node:crypto";
import type { SqlDatabase } from "./db";
import {
  dayKeySchema,
  todayChatBlockSchema,
  todayChatMessageMetaSchema,
  todayChatMessageSchema,
  type TodayChatBlock,
  type TodayChatMessage,
} from "./today-chat-types";
import { z } from "zod";

type TodayChatRow = {
  id: string;
  day_key: string;
  seq: number;
  role: "user" | "assistant";
  text: string;
  blocks_json: string;
  meta_json: string | null;
  created_at: number;
};

const blocksArraySchema = z.array(todayChatBlockSchema);

function parseRow(row: TodayChatRow): TodayChatMessage | null {
  try {
    const blocks = blocksArraySchema.parse(JSON.parse(row.blocks_json || "[]"));
    const meta = row.meta_json
      ? todayChatMessageMetaSchema.parse(JSON.parse(row.meta_json))
      : undefined;
    return todayChatMessageSchema.parse({
      id: row.id,
      dayKey: row.day_key,
      seq: Number(row.seq),
      role: row.role,
      text: row.text,
      blocks,
      createdAt: Number(row.created_at),
      ...(meta ? { meta } : {}),
    });
  } catch {
    return null;
  }
}

export class TodayChatStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly isSandbox = false,
    private readonly ensureReady?: () => Promise<void>,
  ) {}

  private async ready(): Promise<void> {
    if (this.ensureReady) await this.ensureReady();
  }

  async initialize(): Promise<void> {
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS today_chat_messages (
        id TEXT PRIMARY KEY,
        day_key TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        text TEXT NOT NULL,
        blocks_json TEXT NOT NULL DEFAULT '[]',
        meta_json TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS today_chat_day_seq ON today_chat_messages(day_key, seq);
    `);
  }

  async listByDay(dayKey: string): Promise<TodayChatMessage[]> {
    await this.ready();
    const validDay = dayKeySchema.parse(dayKey);
    const rows = await this.db.all<TodayChatRow>(
      "SELECT id, day_key, seq, role, text, blocks_json, meta_json, created_at FROM today_chat_messages WHERE day_key = ? ORDER BY seq ASC",
      [validDay],
    );
    const out: TodayChatMessage[] = [];
    for (const row of rows) {
      const parsed = parseRow(row);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  async append(input: {
    id?: string;
    dayKey: string;
    role: "user" | "assistant";
    text: string;
    blocks?: TodayChatBlock[];
    meta?: TodayChatMessage["meta"];
    createdAt?: number;
  }): Promise<TodayChatMessage> {
    await this.ready();
    if (this.isSandbox) {
      throw new Error("Today chat is disabled in test mode.");
    }
    const validDay = dayKeySchema.parse(input.dayKey);
    const validBlocks = blocksArraySchema.parse(input.blocks ?? []);
    const validMeta = input.meta ? todayChatMessageMetaSchema.parse(input.meta) : undefined;
    const id = input.id ?? randomUUID();
    const createdAt = input.createdAt ?? Date.now();

    return this.db.transaction(async () => {
      const row = await this.db.get<{ nextSeq: number }>(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM today_chat_messages WHERE day_key = ?",
        [validDay],
      );
      const seq = Number(row?.nextSeq ?? 1);
      await this.db.run(
        "INSERT INTO today_chat_messages(id, day_key, seq, role, text, blocks_json, meta_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
        [
          id,
          validDay,
          seq,
          input.role,
          input.text,
          JSON.stringify(validBlocks),
          validMeta ? JSON.stringify(validMeta) : null,
          createdAt,
        ],
      );
      return todayChatMessageSchema.parse({
        id,
        dayKey: validDay,
        seq,
        role: input.role,
        text: input.text,
        blocks: validBlocks,
        createdAt,
        ...(validMeta ? { meta: validMeta } : {}),
      });
    });
  }

  async updateBlocks(
    dayKey: string,
    messageId: string,
    blocks: TodayChatBlock[],
  ): Promise<TodayChatMessage | null> {
    await this.ready();
    if (this.isSandbox) {
      throw new Error("Today chat is disabled in test mode.");
    }
    const validDay = dayKeySchema.parse(dayKey);
    const validBlocks = blocksArraySchema.parse(blocks);
    await this.db.run(
      "UPDATE today_chat_messages SET blocks_json = ? WHERE id = ? AND day_key = ?",
      [JSON.stringify(validBlocks), messageId, validDay],
    );
    const row = await this.db.get<TodayChatRow>(
      "SELECT id, day_key, seq, role, text, blocks_json, meta_json, created_at FROM today_chat_messages WHERE id = ? AND day_key = ?",
      [messageId, validDay],
    );
    return row ? parseRow(row) : null;
  }

  async clearDay(dayKey: string): Promise<void> {
    await this.ready();
    const validDay = dayKeySchema.parse(dayKey);
    await this.db.run("DELETE FROM today_chat_messages WHERE day_key = ?", [validDay]);
  }

  async clearAll(): Promise<void> {
    await this.ready();
    await this.db.exec("DELETE FROM today_chat_messages");
  }
}
