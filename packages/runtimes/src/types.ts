export type RuntimeId = string;

export type RunRequest = {
  language: RuntimeId;
  code: string;
  entryPath?: string;
  files?: Record<string, string>;
  stdin?: string;
  args?: string[];
  timeoutMs?: number;
  optimization?: "O2" | "O0";
  signal?: AbortSignal;
};

export type RunResponse = {
  ok: boolean;
  status: "ok" | "compile-error" | "runtime-error" | "timeout";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  compileError?: string;
  compileMs: number;
  runMs: number;
  engine: string;
};

export type RuntimeFallbackTransport = (req: RunRequest) => Promise<RunResponse>;

export type LanguageRuntimePlugin = {
  id: RuntimeId;
  label: string;
  engineLabel: string;
  workerUrl?: string;
  hostKey?: string;
  offlineCapable: boolean;
  run(req: RunRequest): Promise<RunResponse>;
  fallbackTransport?: RuntimeFallbackTransport;
};

export type RuntimeAssetSpec = {
  languageId: string;
  runtimeDir: string;
  licenseNoticePath?: string;
  offlinePrecacheUrls: string[];
  description: string;
  approxSizeMb?: number;
  sharedRuntimeDeps?: string[];
};
