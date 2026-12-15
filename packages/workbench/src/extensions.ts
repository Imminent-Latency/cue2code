import type { ReactNode } from "react";
import type {
  CodeEditorHandle,
  EditOp,
  EditorActionSpec,
  EditorDecorationSpec,
  EditorSelectionContext,
} from "@cue2code/code-editor";
import type { IntelliSenseRegistry } from "@cue2code/intellisense";
import type { RuntimeRegistry, RunRequest, RunResponse } from "@cue2code/runtimes";
import type { FileSystemProvider } from "@cue2code/vfs";
import type { DockZone } from "./layout";
import type { ExtensionCapability, ExtensionPolicy } from "./policy";

export type WorkbenchCommandDef = {
  id: string;
  title: string;
  category?: string;
  keybinding?: string;
  when?: () => boolean;
  run: () => void | Promise<void>;
};

export type StatusBarItemDef = {
  id: string;
  alignment: "left" | "right";
  priority?: number;
  text: string;
  tooltip?: string;
  tone?: "default" | "error" | "warning" | "ok";
  ariaLabel?: string;
  ariaExpanded?: boolean;
  ariaHasPopup?: "listbox" | "menu" | "dialog";
  className?: string;
  onClick?: () => void;
};

export type ToolbarSlotName = "leading" | "center" | "actions" | "trailing";

export type ToolbarSlotEntry = {
  id: string;
  slot: ToolbarSlotName;
  order?: number;
  render: () => ReactNode;
};

export type ExtensionDockPaneDef = {
  id: string;
  title: string;
  icon: ReactNode;
  defaultZone: DockZone;
  allowedZones?: DockZone[];
  defaultCollapsed?: boolean;
  /**
   * Controls whether this pane inherits the active workbench theme tokens.
   * Defaults to `true`; custom panes can set `false` to preserve host styling.
   */
  inheritTheme?: boolean;
  badge?: string | number;
  headerActions?: ReactNode;
  render: (ctx: { zone: DockZone; close: () => void }) => ReactNode;
};

export type VirtualEditorTab = {
  id: string;
  type: string;
  title: string;
  props?: Record<string, unknown>;
};

export type VirtualEditorTabRenderer = {
  type: string;
  title?: string;
  render: (tab: VirtualEditorTab, helpers: { close: () => void }) => ReactNode;
};

export type EditorContentEvent = {
  value: string;
  edits: EditOp[];
  origin: string;
  filePath?: string;
};

export type DiagnosticSummary = {
  count: number;
  status: string;
  detail?: string;
  filePath?: string;
};

export type WorkbenchExtensionContext = {
  readonly editor: {
    getActiveDocument(): { filePath?: string; language: string; content: string } | null;
    getHandle(): CodeEditorHandle | null;
    onDidChangeContent(listener: (ev: EditorContentEvent) => void): () => void;
    onDidChangeSelection(listener: (ctx: EditorSelectionContext) => void): () => void;
    onDidChangeDiagnostics(listener: (summary: DiagnosticSummary) => void): () => void;
    revealRange(range: { startLine: number; startColumn: number; endLine?: number; endColumn?: number }): void;
    applyEdits(edits: Array<{ startLine: number; startColumn: number; endLine: number; endColumn: number; text: string }>): void;
    setDecorations(owner: string, decorations: EditorDecorationSpec[]): void;
    openDiff(opts: { title: string; original: string; modified: string; language: string; onApproveApply?: () => void }): void;
    registerEditorAction(action: EditorActionSpec): () => void;
  };
  readonly workspace: {
    getFileSystem(): FileSystemProvider | null;
    getActiveFile(): string | undefined;
    openFile(path: string): void;
    listFiles(): Promise<Record<string, string>>;
  };
  readonly intellisense: {
    getRegistry(): IntelliSenseRegistry;
    inspectSymbol: IntelliSenseRegistry["inspectSymbol"];
  };
  readonly runtimes: {
    getRegistry(): RuntimeRegistry;
    run(req: RunRequest): Promise<RunResponse>;
  };
  readonly ui: {
    registerDockPane(def: ExtensionDockPaneDef): () => void;
    openPane(id: string): void;
    registerEditorTabType(renderer: VirtualEditorTabRenderer): () => void;
    openVirtualTab(tab: VirtualEditorTab): void;
    closeVirtualTab(id: string): void;
    registerToolbarSlot(slot: ToolbarSlotName, entry: Omit<ToolbarSlotEntry, "slot">): () => void;
    registerStatusBarItem(item: StatusBarItemDef): () => void;
    registerCommand(cmd: WorkbenchCommandDef): () => void;
  };
  readonly policy: ExtensionPolicy;
};

export type WorkbenchExtension = {
  id: string;
  name?: string;
  requires?: ExtensionCapability[];
  activate(ctx: WorkbenchExtensionContext): void | (() => void);
};

export class WorkbenchExtensionHost {
  readonly policy: ExtensionPolicy;
  readonly dockPanes = new Map<string, ExtensionDockPaneDef>();
  readonly tabRenderers = new Map<string, VirtualEditorTabRenderer>();
  readonly virtualTabs = new Map<string, VirtualEditorTab>();
  readonly commands = new Map<string, WorkbenchCommandDef>();
  readonly statusItems = new Map<string, StatusBarItemDef>();
  readonly toolbarSlots = new Map<string, ToolbarSlotEntry>();
  readonly editorActions = new Map<string, EditorActionSpec>();

  private readonly activated = new Map<string, (() => void) | void>();
  private readonly listeners = new Set<() => void>();
  private readonly contentListeners = new Set<(ev: EditorContentEvent) => void>();
  private readonly selectionListeners = new Set<(ctx: EditorSelectionContext) => void>();
  private readonly diagnosticsListeners = new Set<(summary: DiagnosticSummary) => void>();

  private editorHandleGetter: () => CodeEditorHandle | null = () => null;
  private activeDocGetter: () => { filePath?: string; language: string; content: string } | null = () => null;
  private fsGetter: () => FileSystemProvider | null = () => null;
  private openFileHandler: (path: string) => void = () => {};
  private openPaneHandler: (id: string) => void = () => {};
  private readonly intellisenseRegistry: IntelliSenseRegistry;
  private readonly runtimeRegistry: RuntimeRegistry;

  constructor(opts: {
    policy: ExtensionPolicy;
    intellisense: IntelliSenseRegistry;
    runtimes: RuntimeRegistry;
  }) {
    this.policy = opts.policy;
    this.intellisenseRegistry = opts.intellisense;
    this.runtimeRegistry = opts.runtimes;
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  bindHost(bindings: {
    getEditorHandle?: () => CodeEditorHandle | null;
    getActiveDocument?: () => { filePath?: string; language: string; content: string } | null;
    getFileSystem?: () => FileSystemProvider | null;
    onOpenFile?: (path: string) => void;
    onOpenPane?: (id: string) => void;
  }) {
    if (bindings.getEditorHandle) this.editorHandleGetter = bindings.getEditorHandle;
    if (bindings.getActiveDocument) this.activeDocGetter = bindings.getActiveDocument;
    if (bindings.getFileSystem) this.fsGetter = bindings.getFileSystem;
    if (bindings.onOpenFile) this.openFileHandler = bindings.onOpenFile;
    if (bindings.onOpenPane) this.openPaneHandler = bindings.onOpenPane;
  }

  emitContentChange(ev: EditorContentEvent) {
    for (const listener of this.contentListeners) listener(ev);
  }

  emitSelectionChange(ctx: EditorSelectionContext) {
    for (const listener of this.selectionListeners) listener(ctx);
  }

  emitDiagnosticsChange(summary: DiagnosticSummary) {
    for (const listener of this.diagnosticsListeners) listener(summary);
  }

  canActivate(ext: WorkbenchExtension): boolean {
    if (!ext.requires || ext.requires.length === 0) return true;
    return ext.requires.every((cap) => this.policy.can(cap));
  }

  activate(ext: WorkbenchExtension): boolean {
    if (this.activated.has(ext.id)) return true;
    if (!this.canActivate(ext)) return false;

    const cleanup = ext.activate(this.createContext());
    this.activated.set(ext.id, cleanup);
    this.notify();
    return true;
  }

  deactivate(id: string) {
    const cleanup = this.activated.get(id);
    if (!this.activated.has(id)) return;
    this.activated.delete(id);
    try {
      cleanup?.();
    } finally {
      this.notify();
    }
  }

  disposeAll() {
    for (const id of [...this.activated.keys()]) {
      this.deactivate(id);
    }
  }

  isActivated(id: string): boolean {
    return this.activated.has(id);
  }

  getCommands(): WorkbenchCommandDef[] {
    return [...this.commands.values()].filter((c) => (c.when ? c.when() : true));
  }

  getStatusBarItems(): StatusBarItemDef[] {
    return [...this.statusItems.values()].sort(
      (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    );
  }

  getDockPanes(): ExtensionDockPaneDef[] {
    return [...this.dockPanes.values()];
  }

  getToolbarSlots(slot: ToolbarSlotName): ToolbarSlotEntry[] {
    return [...this.toolbarSlots.values()]
      .filter((entry) => entry.slot === slot)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  getVirtualTabs(): VirtualEditorTab[] {
    return [...this.virtualTabs.values()];
  }

  closeVirtualTab(id: string): void {
    if (this.virtualTabs.delete(id)) {
      this.notify();
    }
  }

  createContext(): WorkbenchExtensionContext {
    return {
      editor: {
        getActiveDocument: () => this.activeDocGetter(),
        getHandle: () => this.editorHandleGetter(),
        onDidChangeContent: (listener) => {
          this.contentListeners.add(listener);
          return () => this.contentListeners.delete(listener);
        },
        onDidChangeSelection: (listener) => {
          this.selectionListeners.add(listener);
          return () => this.selectionListeners.delete(listener);
        },
        onDidChangeDiagnostics: (listener) => {
          this.diagnosticsListeners.add(listener);
          return () => this.diagnosticsListeners.delete(listener);
        },
        revealRange: (range) => {
          this.editorHandleGetter()?.revealRange(range);
        },
        applyEdits: (edits) => {
          this.policy.assertCan("editCode", "applyEdits");
          this.editorHandleGetter()?.applyEdits(edits);
        },
        setDecorations: (owner, decorations) => {
          this.editorHandleGetter()?.setDecorations(owner, decorations);
        },
        openDiff: (opts) => {
          this.policy.assertCan("virtualTabs", "openDiff");
          this.virtualTabs.set(`diff:${opts.title}`, {
            id: `diff:${opts.title}`,
            type: "diff",
            title: opts.title,
            props: opts,
          });
          this.notify();
        },
        registerEditorAction: (action) => {
          this.editorActions.set(action.id, action);
          this.notify();
          return () => {
            this.editorActions.delete(action.id);
            this.notify();
          };
        },
      },
      workspace: {
        getFileSystem: () => this.fsGetter(),
        getActiveFile: () => this.activeDocGetter()?.filePath,
        openFile: (path) => this.openFileHandler(path),
        listFiles: async () => (await this.fsGetter()?.listFiles()) ?? {},
      },
      intellisense: {
        getRegistry: () => this.intellisenseRegistry,
        inspectSymbol: (id, params, signal) =>
          this.intellisenseRegistry.inspectSymbol(id, params, signal),
      },
      runtimes: {
        getRegistry: () => this.runtimeRegistry,
        run: (req) => {
          this.policy.assertCan("runCode", "runtimes.run");
          return this.runtimeRegistry.run(req);
        },
      },
      ui: {
        registerDockPane: (def) => {
          this.dockPanes.set(def.id, def);
          this.notify();
          return () => {
            this.dockPanes.delete(def.id);
            this.notify();
          };
        },
        openPane: (id) => this.openPaneHandler(id),
        registerEditorTabType: (renderer) => {
          this.tabRenderers.set(renderer.type, renderer);
          this.notify();
          return () => {
            this.tabRenderers.delete(renderer.type);
            this.notify();
          };
        },
        openVirtualTab: (tab) => {
          this.policy.assertCan("virtualTabs", "openVirtualTab");
          this.virtualTabs.set(tab.id, tab);
          this.notify();
        },
        closeVirtualTab: (id) => {
          this.virtualTabs.delete(id);
          this.notify();
        },
        registerToolbarSlot: (slot, entry) => {
          this.toolbarSlots.set(entry.id, { ...entry, slot });
          this.notify();
          return () => {
            this.toolbarSlots.delete(entry.id);
            this.notify();
          };
        },
        registerStatusBarItem: (item) => {
          this.statusItems.set(item.id, item);
          this.notify();
          return () => {
            this.statusItems.delete(item.id);
            this.notify();
          };
        },
        registerCommand: (cmd) => {
          this.commands.set(cmd.id, cmd);
          this.notify();
          return () => {
            this.commands.delete(cmd.id);
            this.notify();
          };
        },
      },
      policy: this.policy,
    };
  }
}
