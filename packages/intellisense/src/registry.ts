import type {
  LanguageHostHooks,
  LanguageIntelligencePlugin,
  LanguageLspEngine,
  LspHover,
  LspPosition,
} from "./types";

type RegisteredEntry = {
  plugin: LanguageIntelligencePlugin;
  hooks: LanguageHostHooks;
  engine?: LanguageLspEngine;
};

export class IntelliSenseRegistry {
  private readonly entries = new Map<string, RegisteredEntry>();

  register(plugin: LanguageIntelligencePlugin, hooks: LanguageHostHooks = {}): this {
    this.entries.set(plugin.id, { plugin, hooks });
    return this;
  }

  setHostHooks(id: string, hooks: LanguageHostHooks): void {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`Unknown IntelliSense plugin: ${id}`);
    entry.hooks = hooks;
    entry.engine = undefined;
  }

  get(id: string): LanguageIntelligencePlugin | undefined {
    return this.entries.get(id)?.plugin;
  }

  getHooks(id: string): LanguageHostHooks {
    return this.entries.get(id)?.hooks ?? {};
  }

  getByExtension(filePath: string): LanguageIntelligencePlugin | undefined {
    const lower = filePath.toLowerCase();
    for (const { plugin } of this.entries.values()) {
      if (plugin.extensions.some((ext) => lower.endsWith(ext))) {
        return plugin;
      }
    }
    return undefined;
  }

  list(): LanguageIntelligencePlugin[] {
    return [...this.entries.values()].map((e) => e.plugin);
  }

  getEngine(id: string): LanguageLspEngine {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`No IntelliSense plugin registered for "${id}"`);
    if (!entry.engine) {
      entry.engine = entry.plugin.createEngine(entry.hooks);
    }
    return entry.engine;
  }

  allEngines(): LanguageLspEngine[] {
    return [...this.entries.keys()].map((id) => this.getEngine(id));
  }

  isReady(id: string, state: string): boolean {
    if (!this.entries.has(id)) return false;
    return /ready$/i.test(state);
  }

  async inspectSymbol(
    id: string,
    params: {
      text: string;
      position: LspPosition;
      filePath?: string;
      workspaceFiles?: Record<string, string>;
      hostContext?: unknown;
    },
    signal?: AbortSignal,
  ): Promise<{ hover?: LspHover | null; signatures?: unknown; definition?: unknown }> {
    const engine = this.getEngine(id);
    const res = await engine.request(
      "inspect",
      {
        text: params.text,
        position: params.position,
        ...(params.filePath ? { filePath: params.filePath } : {}),
        ...(params.workspaceFiles ? { workspaceFiles: params.workspaceFiles } : {}),
        ...(params.hostContext !== undefined ? { supportContext: params.hostContext } : {}),
      },
      signal,
    );
    return res ?? {};
  }
}
