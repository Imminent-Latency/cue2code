import { failure, httpError, json, localRequest } from "@/lib/http";
import { hasActiveRun, systemsCheckHelpRunKey } from "@/lib/agent-abort";
import { ALL_LANGUAGE_IDS, type LanguageId } from "@/lib/languages";
import { hasCapability } from "@/lib/platform/capabilities";
import { resolveProfileLanguage } from "@/lib/profiles";
import { database } from "@/lib/store";
import { systemsCheckDatabase } from "@/lib/systemscheck-store";
import { defaultEntryPath } from "@/lib/aoc-project";
import {
  SYSTEMSCHECK_MAX_MISSION,
  systemsCheckStarterSource,
} from "@/lib/systemscheck-types";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ mission: string }> },
) {
  try {
    await localRequest(req);
    const { mission: rawMission } = await params;
    const missionNum = Number(rawMission);
    if (
      !Number.isInteger(missionNum) ||
      missionNum < 1 ||
      missionNum > SYSTEMSCHECK_MAX_MISSION
    ) {
      throw httpError("Invalid Systems Check mission.", 400);
    }

    let defaultLang: LanguageId = "java";
    try {
      defaultLang = await resolveProfileLanguage(await database());
    } catch {
      defaultLang = "java";
    }

    const store = await systemsCheckDatabase();
    const mission = await store.getMission(missionNum, defaultLang);
    if (
      mission.help.some((h) => h.state === "pending") &&
      !hasActiveRun(systemsCheckHelpRunKey(missionNum))
    ) {
      mission.help = await store.markPendingHelpStopped(
        missionNum,
        "Lookup interrupted before it finished.",
      );
    }

    const starters = Object.fromEntries(
      ALL_LANGUAGE_IDS.map((lang) => [
        lang,
        systemsCheckStarterSource(lang, missionNum),
      ]),
    ) as Record<LanguageId, string>;

    const filesystemProjects = hasCapability("aocWorkspaces");
    const projects = filesystemProjects
      ? (Object.fromEntries(
          await Promise.all(
            ALL_LANGUAGE_IDS.map(async (lang) => [
              lang,
              await store.ensureProjectForMission(missionNum, lang),
            ]),
          ),
        ) as Record<
          LanguageId,
          Awaited<ReturnType<typeof store.ensureProjectForMission>>
        >)
      : Object.fromEntries(
          ALL_LANGUAGE_IDS.map((language) => {
            const entry = defaultEntryPath(language, missionNum);
            return [
              language,
              {
                mission: missionNum,
                language,
                rootDir: "",
                folders: [],
                files: {
                  [entry]: mission.sources[language] ?? starters[language],
                },
              },
            ];
          }),
        );

    return json({
      mission,
      starters,
      projects,
      filesystemProjects,
    });
  } catch (e) {
    return failure(e);
  }
}
