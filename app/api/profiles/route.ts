import { z } from "zod";
import { failure, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { assertCapability } from "@/lib/platform/capabilities";
import { sandboxMode } from "@/lib/practice-storage.mjs";
import {
  createProfile,
  deleteProfile,
  listProfiles,
  profileNameSchema,
  renameProfile,
  setActiveProfileLanguage,
  switchProfile,
} from "@/lib/profiles";

export const runtime = "nodejs";

const profilePostSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create"),
      name: profileNameSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("switch"),
      profileId: z.string().trim().min(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("rename"),
      profileId: z.string().trim().min(1),
      name: profileNameSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("delete"),
      profileId: z.string().trim().min(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("set-language"),
      language: languageIdSchema,
    })
    .strict(),
]);

export async function GET(req: Request) {
  try {
    await localRequest(req);
    assertCapability("localProfiles", "Local profile management is disabled in this runtime.");
    return json(await listProfiles());
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = profilePostSchema.parse(await req.json());
    await localRequest(req);
    if (body.action === "set-language") {
      return json(await setActiveProfileLanguage(body.language));
    }
    assertCapability(
      "localProfiles",
      "Local profile management is disabled in this runtime.",
    );
    if (sandboxMode()) {
      throw new Error("Profile changes are unavailable in test mode.");
    }
    if (body.action === "create") {
      return json({
        ...(await createProfile(body.name)),
        reloadRequired: true,
      });
    }
    if (body.action === "switch") {
      return json({
        ...(await switchProfile(body.profileId)),
        reloadRequired: true,
      });
    }
    if (body.action === "rename") {
      return json(await renameProfile(body.profileId, body.name));
    }
    return json({
      ...(await deleteProfile(body.profileId)),
      reloadRequired: true,
    });
  } catch (e) {
    return failure(e);
  }
}
