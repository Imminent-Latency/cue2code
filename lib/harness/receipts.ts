import { createHash } from "node:crypto";

export type StoredReceipt = {
  id: string;
  tool: string;
  input: unknown;
  result: unknown;
  capturedAt: number;
};

/** Generalized tamper-evident receipt ledger scoped to a single run/attempt. */
export class ReceiptLedger {
  private readonly receipts = new Map<string, StoredReceipt>();

  capture(tool: string, input: unknown, result: unknown): string {
    const id = createHash("sha256")
      .update(JSON.stringify({ tool, input, result }))
      .digest("hex")
      .slice(0, 20);
    if (!this.receipts.has(id)) {
      this.receipts.set(id, {
        id,
        tool,
        input,
        result,
        capturedAt: Date.now(),
      });
    }
    return id;
  }

  get(id: string): StoredReceipt | undefined {
    return this.receipts.get(id);
  }

  has(id: string): boolean {
    return this.receipts.has(id);
  }

  listByTool(tool: string): StoredReceipt[] {
    return [...this.receipts.values()].filter((r) => r.tool === tool);
  }

  bundle(): { receipts: Array<{ id: string; tool: string; input: unknown; result: unknown }> } {
    return {
      receipts: [...this.receipts.values()].map(({ id, tool, input, result }) => ({
        id,
        tool,
        input,
        result,
      })),
    };
  }
}
