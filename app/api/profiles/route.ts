import { z } from "zod";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { sandboxMode } from "@/lib/practice-storage.mjs";
import {
  createProfile,
  deleteProfile,
  listProfiles,
  profileManagementAvailable,
  profileNameSchema,
  profilesHostManaged,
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

/** Profiles are managed locally, or by a host that keeps them for the account. */
function assertProfileManagement() {
  if (!profileManagementAvailable()) {
    throw httpError("Local profile management is disabled in this runtime.", 501);
  }
}

/**
 * A profile change moves the page to another profile. The response names that profile
 * as its data generation, so the page's next requests run in it. The local registry
 * does the same by rotating its generation token; a host binds one profile to a
 * request, so here the response carries the profile the page continues in.
 */
function profileChange(payload: { activeProfileId: string }) {
  const response = json({ ...payload, reloadRequired: true });
  if (profilesHostManaged()) {
    response.headers.set("X-C2C-Data-Generation", payload.activeProfileId);
  }
  return response;
}

export async function GET(req: Request) {
  try {
    await localRequest(req);
    assertProfileManagement();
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
    assertProfileManagement();
    if (sandboxMode()) {
      throw new Error("Profile changes are unavailable in test mode.");
    }
    if (body.action === "create") {
      return profileChange(await createProfile(body.name));
    }
    if (body.action === "switch") {
      return profileChange(await switchProfile(body.profileId));
    }
    if (body.action === "rename") {
      return json(await renameProfile(body.profileId, body.name));
    }
    return profileChange(await deleteProfile(body.profileId));
  } catch (e) {
    return failure(e);
  }
}
