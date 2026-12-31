import type { ProjectCopy } from "./project-copies";

export const DEFAULT_EXPLORE_VERSIONS = 3;
export const MAX_EXPLORE_VERSIONS = 8;

const NAME_LINE =
  "Start your final answer with one line in this form: `Version: <name of two or three words> | <the idea in one sentence>`.";

function describe({ label, name, idea }: ProjectCopy["versions"][number]): string {
  return [label, name && `"${name}"`, idea && `(${idea})`].filter(Boolean).join(" ");
}

/** Tells the agent which version its files are at, and how to read the others. */
export function versionsNote(copy: ProjectCopy, target: string): string {
  const current = copy.versions.find((v) => v.commit === target);
  const others = copy.versions.filter((v) => v.commit !== target);
  return [
    current
      ? `The files are at version ${describe(current)}. Build on it.`
      : target === copy.base
        ? "The files are at the starting point, without any version's changes."
        : "The files include the changes that the user applied to the project. Keep them.",
    ...(copy.agentAt !== undefined && copy.agentAt !== target
      ? ["They changed since your last message, so read them again before you edit."]
      : []),
    ...(others.length > 0
      ? [
          `Other versions are Git commits you can read with \`git show\` or \`git diff\`, but do not check them out: ${others
            .map((v) => `${describe(v)} ${v.commit.slice(0, 12)}`)
            .join("; ")}.`,
        ]
      : []),
  ].join(" ");
}

export function firstVersionNote(total: number): string {
  return [
    `The user wants ${total} clearly different versions of the request below. You make each one in its own turn, from the same starting point.`,
    "Give every version its own direction, for example in layout, density, hierarchy or interaction. Different colours alone are not enough.",
    `Make only version 1 of ${total} now, as working code. ${NAME_LINE}`,
  ].join(" ");
}

export function nextVersionPrompt(
  copy: ProjectCopy,
  made: readonly string[],
  { index, total }: { index: number; total: number },
): string {
  const earlier = copy.versions.filter((v) => made.includes(v.commit));
  return [
    `Make version ${index} of ${total} for the same request.`,
    "The files are back at the starting point, so read them again before you edit.",
    ...(earlier.length > 0
      ? [`It must be clearly different from: ${earlier.map(describe).join("; ")}.`]
      : []),
    NAME_LINE,
  ].join(" ");
}

/** Reads the line the agent was asked for. It may have repeated it, so the last one counts. */
export function readVersionName(answer: string): { name?: string; idea?: string } {
  const lines = [...answer.matchAll(/^[\s>*_`#-]*Version:\s*([^|\n]+)\|([^\n]+)$/gim)];
  const [, name = "", idea = ""] = lines.at(-1) ?? [];
  const clean = (text: string, length: number) =>
    text.replace(/[*_`<>]/g, "").trim().slice(0, length);
  return {
    ...(clean(name, 40) ? { name: clean(name, 40) } : {}),
    ...(clean(idea, 160) ? { idea: clean(idea, 160) } : {}),
  };
}
