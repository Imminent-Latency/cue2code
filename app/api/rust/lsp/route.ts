import { z } from "zod";
import { failure, json, localRequest } from "@/lib/http";
import { assertCapability } from "@/lib/platform/capabilities";
import { rustLsp } from "@/lib/rust-lsp";

export const runtime = "nodejs";

const posSchema = z.object({
  line: z.number().int().nonnegative(),
  character: z.number().int().nonnegative(),
});

const bodySchema = z.object({
  method: z.enum([
    "prepare",
    "diagnostics",
    "completion",
    "hover",
    "inspect",
    "signatureHelp",
    "definition",
    "references",
    "documentSymbols",
    "prepareRename",
    "rename",
    "format",
  ]),
  text: z.string().max(200000).optional(),
  filePath: z.string().max(180).optional(),
  workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
  position: posSchema.optional(),
  newName: z.string().max(200).optional(),
  includeDeclaration: z.boolean().optional(),
  options: z
    .object({
      tabSize: z.number().int().min(1).max(16).optional(),
      insertSpaces: z.boolean().optional(),
    })
    .optional(),
});

export async function GET(req: Request) {
  try {
    await localRequest(req);
    assertCapability("localLsp", "Local Rust LSP is disabled in this runtime.");
    return json({ status: rustLsp().status() });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    assertCapability("localLsp", "Local Rust LSP is disabled in this runtime.");
    const body = bodySchema.parse(await req.json());
    const server = rustLsp();
    if (body.method === "prepare") {
      return json({ status: await server.prepare() });
    }
    const res = await server.query(body.method, body.text ?? "", {
      filePath: body.filePath,
      workspaceFiles: body.workspaceFiles,
      position: body.position,
      newName: body.newName,
      includeDeclaration: body.includeDeclaration,
      options: body.options,
    });
    return json(res);
  } catch (e) {
    return failure(e);
  }
}
