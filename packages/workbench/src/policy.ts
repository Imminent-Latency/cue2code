export type ExtensionCapability =
  | "readCode"
  | "editCode"
  | "inlineCompletions"
  | "runCode"
  | "network"
  | "localTools"
  | "virtualTabs"
  | "solutions"
  | "aiAssist";

export type WorkbenchMode = "assessment" | "review" | "aoc" | "sandbox" | "ide";

export type ExtensionPolicy = {
  readonly mode: WorkbenchMode;
  readonly allowedCapabilities: ReadonlySet<ExtensionCapability>;
  can(capability: ExtensionCapability): boolean;
  assertCan(capability: ExtensionCapability, actionLabel?: string): void;
};

const DEFAULT_MODE_CAPABILITIES: Record<WorkbenchMode, ExtensionCapability[]> = {
  assessment: ["readCode", "runCode"],
  review: ["readCode", "virtualTabs", "solutions", "aiAssist"],
  aoc: ["readCode", "editCode", "runCode", "localTools", "virtualTabs", "aiAssist"],
  sandbox: [
    "readCode",
    "editCode",
    "inlineCompletions",
    "runCode",
    "network",
    "localTools",
    "virtualTabs",
    "solutions",
    "aiAssist",
  ],
  ide: [
    "readCode",
    "editCode",
    "inlineCompletions",
    "runCode",
    "network",
    "localTools",
    "virtualTabs",
    "solutions",
    "aiAssist",
  ],
};

export function createPolicy(
  mode: WorkbenchMode,
  overrides?: {
    allow?: ExtensionCapability[];
    deny?: ExtensionCapability[];
  },
): ExtensionPolicy {
  const set = new Set<ExtensionCapability>(DEFAULT_MODE_CAPABILITIES[mode] ?? []);
  for (const cap of overrides?.allow ?? []) set.add(cap);
  for (const cap of overrides?.deny ?? []) set.delete(cap);

  return {
    mode,
    allowedCapabilities: set,
    can(capability) {
      return set.has(capability);
    },
    assertCan(capability, actionLabel) {
      if (!set.has(capability)) {
        throw new Error(
          `${actionLabel ?? "This action"} is disabled in ${mode} mode (missing capability: ${capability}).`,
        );
      }
    },
  };
}
