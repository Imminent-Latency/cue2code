import {
  AOC_YEAR,
  parseAocCalendar,
  parseAocDay,
} from "../spikes/leetcode/aoc-client.mjs";
import type { AocCalendar, AocExampleCase } from "./aoc-types";

const AOC_USER_AGENT =
  "github.com/Imminent-Latency/duoleetcode (Cue2Code local AoC 2026 reader)";
const MIN_REQUEST_INTERVAL_MS = 2000;
const REQUEST_TIMEOUT_MS = 15000;

const sharedThrottle = globalThis as typeof globalThis & {
  duoAocPublicLastRequestAt?: number;
};

async function politeFetchText(url: string): Promise<string> {
  const now = Date.now();
  const last = sharedThrottle.duoAocPublicLastRequestAt ?? 0;
  const wait = MIN_REQUEST_INTERVAL_MS - (now - last);
  if (wait > 0) {
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  sharedThrottle.duoAocPublicLastRequestAt = Date.now();

  const res = await fetch(url, {
    headers: {
      "User-Agent": AOC_USER_AGENT,
      Accept: "text/html",
    },
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (res.status === 404) {
    throw new Error("This Advent of Code 2026 puzzle is not unlocked yet.");
  }
  if (res.status === 429) {
    throw new Error("Advent of Code asked us to slow down. Try again shortly.");
  }
  if (!res.ok) {
    throw new Error(`Advent of Code returned HTTP ${res.status}.`);
  }
  return res.text();
}

export async function fetchPublicAocCalendar(): Promise<AocCalendar> {
  const html = await politeFetchText(`https://adventofcode.com/${AOC_YEAR}`);
  return parseAocCalendar(html, AOC_YEAR) as AocCalendar;
}

export type PublicAocDayPayload = {
  year: number;
  day: number;
  title: string;
  part1Html: string;
  part2Html?: string;
  stars: 0 | 1 | 2;
  solvedAnswers: { part1?: string; part2?: string };
  examples: AocExampleCase[];
  isSignedIn: boolean;
  fetchedAt: number;
};

export async function fetchPublicAocDay(
  day: number,
): Promise<PublicAocDayPayload> {
  if (!Number.isInteger(day) || day < 1 || day > 25) {
    throw new Error("Invalid Advent of Code day.");
  }
  const html = await politeFetchText(
    `https://adventofcode.com/${AOC_YEAR}/day/${day}`,
  );
  return parseAocDay(html, day, AOC_YEAR) as PublicAocDayPayload;
}
