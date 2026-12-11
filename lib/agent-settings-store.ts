import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { c2cEnv } from "./env.mjs";
import { getPlatformContext } from "./platform/context";
import {
  agentSettingsSchema,
  lowSettings,
  normalizeAuditorFallbackPolicy,
  normalizeBackgroundSettings,
  normalizeDefaultLanguage,
  type AgentSettings,
} from "./agent-settings";

export const baselineAgentModel = () =>
  getPlatformContext()?.defaultAgentModel ?? c2cEnv("AGENT_MODEL") ?? "gpt-6.2-sol";
const settingsFile = () =>
  c2cEnv("SETTINGS_FILE") ||
  path.join(process.cwd(), ".local", "agent-settings.json");
function withNormalizedPreferences(
  base: AgentSettings,
  background?: AgentSettings["background"],
  defaultLanguage?: AgentSettings["defaultLanguage"],
  auditorFallback?: AgentSettings["auditorFallback"],
): AgentSettings {
  const normalizedBg = normalizeBackgroundSettings(background);
  const normalizedLang = normalizeDefaultLanguage(defaultLanguage);
  const normalizedFallback = normalizeAuditorFallbackPolicy(auditorFallback);
  const {
    background: _ignoredBg,
    defaultLanguage: _ignoredLang,
    auditorFallback: _ignoredFallback,
    ...rest
  } = base;
  return {
    ...rest,
    ...(normalizedFallback ? { auditorFallback: normalizedFallback } : {}),
    ...(normalizedBg ? { background: normalizedBg } : {}),
    ...(normalizedLang ? { defaultLanguage: normalizedLang } : {}),
  };
}
export function readAgentSettings(
  file?: string,
  model = baselineAgentModel(),
): AgentSettings {
  if (file === undefined) {
    const custom = getPlatformContext()?.readAgentSettings;
    if (custom) return custom();
  }
  const resolvedFile = file ?? settingsFile();
  try {
    const raw = JSON.parse(readFileSync(resolvedFile, "utf8"));
    // Older saved Custom configurations gain new features gracefully.
    if (
      raw?.version === 1 &&
      raw.features &&
      raw.features.reference === undefined
    )
      raw.features.reference = lowSettings(model).features.reference;
    if (
      raw?.version === 1 &&
      raw.features &&
      raw.features.auditor === undefined
    ) {
      raw.features.auditor =
        raw.auditorFallback === "baseline"
          ? lowSettings(model).features.auditor
          : structuredClone(
              raw.features.reflection ?? lowSettings(model).features.auditor,
            );
    }
    const saved = agentSettingsSchema.parse(raw);
    return withNormalizedPreferences(
      saved.preset === "low" ? lowSettings(model) : saved,
      saved.background,
      saved.defaultLanguage,
      saved.preset === "custom" ? saved.auditorFallback : undefined,
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      return lowSettings(model);
    throw new Error(
      "Agent settings could not be read. Restore the settings file before starting an agent.",
    );
  }
}
export function saveAgentSettings(
  input: unknown,
  file?: string,
  model = baselineAgentModel(),
) {
  const parsed = agentSettingsSchema.parse(input);
  const settings = withNormalizedPreferences(
    parsed.preset === "low" ? lowSettings(model) : parsed,
    parsed.background,
    parsed.defaultLanguage,
    parsed.preset === "custom" ? parsed.auditorFallback : undefined,
  );
  const resolvedFile = file ?? settingsFile();
  mkdirSync(path.dirname(resolvedFile), { recursive: true });
  const temporary = resolvedFile + "." + crypto.randomUUID() + ".tmp";
  writeFileSync(temporary, JSON.stringify(settings, null, 2) + "\n", {
    mode: 0o600,
  });
  renameSync(temporary, resolvedFile);
  return settings;
}
