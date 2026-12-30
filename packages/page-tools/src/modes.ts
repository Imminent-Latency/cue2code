import type { PageToolMode } from "./types";

export class PageToolModeRegistry<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TContext = Record<string, unknown>,
> {
  private readonly modes = new Map<
    string,
    PageToolMode<TSemantic, TExtra, TContext>
  >();

  constructor(
    initialModes: readonly PageToolMode<TSemantic, TExtra, TContext>[] = [],
  ) {
    for (const mode of initialModes) {
      this.register(mode);
    }
  }

  register(mode: PageToolMode<TSemantic, TExtra, TContext>): () => void {
    this.modes.set(mode.id, mode);
    return () => {
      if (this.modes.get(mode.id) === mode) {
        this.modes.delete(mode.id);
      }
    };
  }

  unregister(id: string): boolean {
    return this.modes.delete(id);
  }

  get(id: string): PageToolMode<TSemantic, TExtra, TContext> | undefined {
    return this.modes.get(id);
  }

  list(): PageToolMode<TSemantic, TExtra, TContext>[] {
    return Array.from(this.modes.values());
  }
}

export function createProblemReportMode<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TContext = Record<string, unknown>,
>(
  overrides: Partial<PageToolMode<TSemantic, TExtra, TContext>> = {},
): PageToolMode<TSemantic, TExtra, TContext> {
  return {
    id: "problem",
    label: "Report a problem",
    initialStep: "pick",
    defaultAttachScreenshot: true,
    ...overrides,
  };
}

export function createFeatureSuggestionMode<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TContext = Record<string, unknown>,
>(
  overrides: Partial<PageToolMode<TSemantic, TExtra, TContext>> = {},
): PageToolMode<TSemantic, TExtra, TContext> {
  return {
    id: "suggestion",
    label: "Suggest a feature",
    initialStep: "compose",
    defaultAttachScreenshot: false,
    ...overrides,
  };
}

export function createDesignWorkMode<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TContext = Record<string, unknown>,
>(
  overrides: Partial<PageToolMode<TSemantic, TExtra, TContext>> = {},
): PageToolMode<TSemantic, TExtra, TContext> {
  const defaultTool =
    overrides.tools && overrides.tools.length > 0
      ? overrides.tools[0]!
      : "cursor";
  return {
    id: "suggestion",
    label: "Suggest a feature",
    initialStep: "workspace",
    defaultTool,
    defaultAttachScreenshot: false,
    ...overrides,
  };
}
