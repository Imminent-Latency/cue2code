import type { LanguageRuntimePlugin, RunRequest, RunResponse, RuntimeId } from "./types";

export class RuntimeRegistry {
  private readonly plugins = new Map<RuntimeId, LanguageRuntimePlugin>();

  register(plugin: LanguageRuntimePlugin): this {
    this.plugins.set(plugin.id, plugin);
    return this;
  }

  unregister(id: RuntimeId): boolean {
    return this.plugins.delete(id);
  }

  get(id: RuntimeId): LanguageRuntimePlugin | undefined {
    return this.plugins.get(id);
  }

  has(id: RuntimeId): boolean {
    return this.plugins.has(id);
  }

  list(): LanguageRuntimePlugin[] {
    return [...this.plugins.values()];
  }

  async run(req: RunRequest): Promise<RunResponse> {
    const plugin = this.plugins.get(req.language);
    if (!plugin) {
      return {
        ok: false,
        status: "compile-error",
        exitCode: 1,
        stdout: "",
        stderr: "",
        compileError: `Unsupported runtime language: ${req.language}`,
        compileMs: 0,
        runMs: 0,
        engine: "unregistered",
      };
    }

    const res = await plugin.run(req);
    if (!res.ok && res.status === "compile-error" && plugin.fallbackTransport) {
      return plugin.fallbackTransport(req);
    }
    return res;
  }
}
