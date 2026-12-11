import { failure, httpError, json, localRequest } from "@/lib/http";
import { aocHelpRunKey, hasActiveRun } from "@/lib/agent-abort";
import { ALL_LANGUAGE_IDS, type LanguageId } from "@/lib/languages";
import { hasCapability } from "@/lib/platform/capabilities";
import { activeProfileId } from "@/lib/practice-storage.mjs";
import { resolveProfileLanguage } from "@/lib/profiles";
import { database } from "@/lib/store";
import { aocDatabase } from "@/lib/aoc-store";
import { defaultEntryPath } from "@/lib/aoc-project";
import { AOC_YEAR, aocStarterSource } from "@/lib/aoc-types";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ day: string }> },
) {
  try {
    await localRequest(req);
    const { day: rawDay } = await params;
    const dayNum = Number(rawDay);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 25) {
      throw httpError("Invalid Advent of Code day.", 400);
    }
    let defaultLang: LanguageId = "java";
    try {
      defaultLang = await resolveProfileLanguage(
        await database(),
        activeProfileId(),
      );
    } catch {
      defaultLang = "java";
    }
    const store = await aocDatabase();
    const day = await store.getDay(dayNum, defaultLang, AOC_YEAR);
    if (
      day.help.some((h) => h.state === "pending") &&
      !hasActiveRun(aocHelpRunKey(dayNum))
    ) {
      day.help = await store.markPendingHelpStopped(
        dayNum,
        AOC_YEAR,
        "Lookup interrupted before it finished.",
      );
    }
    const starters = Object.fromEntries(
      ALL_LANGUAGE_IDS.map((lang) => [lang, aocStarterSource(lang, dayNum)]),
    ) as Record<LanguageId, string>;
    const filesystemProjects = hasCapability("aocWorkspaces");
    const projects = filesystemProjects
      ? (Object.fromEntries(
          await Promise.all(
            ALL_LANGUAGE_IDS.map(async (lang) => [
              lang,
              await store.ensureProjectForDay(dayNum, lang, AOC_YEAR),
            ]),
          ),
        ) as Record<LanguageId, Awaited<ReturnType<typeof store.ensureProjectForDay>>>)
      : Object.fromEntries(ALL_LANGUAGE_IDS.map(language => {
          const entry = defaultEntryPath(language, dayNum);
          return [language, {
            year: AOC_YEAR, day: dayNum, language, rootDir: "", folders: [],
            files: { [entry]: day.sources[language] ?? starters[language] },
          }];
        }));
    return json({
      day,
      starters,
      projects,
      filesystemProjects,
    });
  } catch (e) {
    return failure(e);
  }
}
