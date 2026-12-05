import { failure, httpError, json, localRequest } from "@/lib/http";
import { activeProfileId } from "@/lib/practice-storage.mjs";
import { resolveProfileLanguage } from "@/lib/profiles";
import { database } from "@/lib/store";
import { aocDatabase } from "@/lib/aoc-store";
import { AOC_YEAR, aocStarterSource } from "@/lib/aoc-types";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ day: string }> },
) {
  try {
    localRequest(req);
    const { day: rawDay } = await params;
    const dayNum = Number(rawDay);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 25) {
      throw httpError("Invalid Advent of Code day.", 400);
    }
    let defaultLang: "java" | "cpp" = "java";
    try {
      defaultLang = resolveProfileLanguage(database(), activeProfileId());
    } catch {
      defaultLang = "java";
    }
    const store = aocDatabase();
    const day = store.getDay(dayNum, defaultLang, AOC_YEAR);
    const javaProject = store.ensureProjectForDay(dayNum, "java", AOC_YEAR);
    const cppProject = store.ensureProjectForDay(dayNum, "cpp", AOC_YEAR);
    return json({
      day,
      starters: {
        java: aocStarterSource("java", dayNum),
        cpp: aocStarterSource("cpp", dayNum),
      },
      projects: {
        java: javaProject,
        cpp: cppProject,
      },
    });
  } catch (e) {
    return failure(e);
  }
}
