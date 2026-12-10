import { z } from "zod";
import { cppLsp } from "@/lib/cpp-lsp";
import { failure, json, localRequest } from "@/lib/http";
import { assertCapability } from "@/lib/platform/capabilities";

export const runtime = "nodejs";

const positionSchema = z.object({
  line: z.number().int().nonnegative(),
  character: z.number().int().nonnegative(),
});

const rangeSchema = z.object({
  start: positionSchema,
  end: positionSchema,
});

const supportContextSchema = z
  .object({
    initialSource: z.string().max(200000).optional(),
    supportCode: z.string().max(20000).optional(),
    content: z.string().max(200000).optional(),
  })
  .optional();

const bodySchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("prepare") }),
  z.object({ method: z.literal("restart") }),
  z.object({ method: z.literal("ping") }),
  z.object({
    method: z.literal("cooldown"),
    minIdleMs: z.number().int().nonnegative().optional(),
  }),
  z.object({
    method: z.literal("diagnostics"),
    text: z.string().max(200000),
    filePath: z.string().max(180).optional(),
    workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
    supportContext: supportContextSchema,
  }),
  z.object({
    method: z.literal("completion"),
    text: z.string().max(200000),
    position: positionSchema,
    filePath: z.string().max(180).optional(),
    workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
    supportContext: supportContextSchema,
  }),
  z.object({
    method: z.literal("codeActions"),
    text: z.string().max(200000),
    range: rangeSchema,
    diagnostics: z
      .array(
        z.object({
          range: rangeSchema,
          severity: z.number().optional(),
          code: z.union([z.string(), z.number()]).optional(),
          source: z.string().optional(),
          message: z.string().max(4000),
        }),
      )
      .max(50),
    filePath: z.string().max(180).optional(),
    workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
    supportContext: supportContextSchema,
  }),
  z.object({
    method: z.literal("inspect"),
    text: z.string().max(200000),
    position: positionSchema,
    filePath: z.string().max(180).optional(),
    workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
    supportContext: supportContextSchema,
  }),
  z.object({
    method: z.enum([
      "hover",
      "signatureHelp",
      "definition",
      "references",
      "prepareRename",
    ]),
    text: z.string().max(200000),
    position: positionSchema,
    includeDeclaration: z.boolean().optional(),
    filePath: z.string().max(180).optional(),
    workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
    supportContext: supportContextSchema,
  }),
  z.object({
    method: z.literal("rename"),
    text: z.string().max(200000),
    position: positionSchema,
    newName: z.string().min(1).max(200),
    filePath: z.string().max(180).optional(),
    workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
    supportContext: supportContextSchema,
  }),
  z.object({
    method: z.enum(["documentSymbols", "format"]),
    text: z.string().max(200000),
    options: z
      .object({
        tabSize: z.number().int().min(1).max(16).optional(),
        insertSpaces: z.boolean().optional(),
      })
      .optional(),
    filePath: z.string().max(180).optional(),
    workspaceFiles: z.record(z.string(), z.string().max(500000)).optional(),
    supportContext: supportContextSchema,
  }),
]);

export async function GET(req: Request) {
  try {
    await localRequest(req);
    assertCapability("localLsp", "Local C++ LSP is disabled in this runtime.");
    return json({ status: cppLsp().status() });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    assertCapability("localLsp", "Local C++ LSP is disabled in this runtime.");
    const body = bodySchema.parse(await req.json());
    const server = cppLsp();
    if (body.method === "prepare") {
      return json({ status: await server.prepare(), result: true });
    }
    if (body.method === "restart") {
      return json({ status: await server.restart(), result: true });
    }
    if (body.method === "ping") {
      return json({ status: await server.ping(), result: true });
    }
    if (body.method === "cooldown") {
      return json({ status: server.cooldown(body.minIdleMs ?? 0), result: true });
    }
    const workspace = (b: {
      filePath?: string;
      workspaceFiles?: Record<string, string>;
    }) =>
      b.filePath
        ? { filePath: b.filePath, files: b.workspaceFiles }
        : undefined;
    if (body.method === "diagnostics") {
      return json({
        result: await server.diagnostics(
          body.text,
          body.supportContext,
          workspace(body),
        ),
      });
    }
    if (body.method === "completion") {
      return json({
        result: await server.completion(
          body.text,
          body.position,
          body.supportContext,
          workspace(body),
        ),
      });
    }
    if (body.method === "codeActions") {
      return json({
        result: await server.codeActions(
          body.text,
          body.range,
          body.diagnostics,
          body.supportContext,
          workspace(body),
        ),
      });
    }
    if (body.method === "inspect") {
      return json({
        result: await server.inspect(
          body.text,
          body.position,
          body.supportContext,
          workspace(body),
        ),
      });
    }
    if (
      body.method === "hover" ||
      body.method === "signatureHelp" ||
      body.method === "definition" ||
      body.method === "references" ||
      body.method === "documentSymbols" ||
      body.method === "format" ||
      body.method === "prepareRename" ||
      body.method === "rename"
    ) {
      return json({
        result: await server.queryMethod(
          body.method,
          body.text,
          {
            position: "position" in body ? body.position : undefined,
            includeDeclaration:
              "includeDeclaration" in body ? body.includeDeclaration : undefined,
            options: "options" in body ? body.options : undefined,
            newName: "newName" in body ? body.newName : undefined,
          },
          body.supportContext,
          workspace(body),
        ),
      });
    }
    throw new Error("Unsupported C++23 LSP operation.");
  } catch (e) {
    return failure(e);
  }
}
