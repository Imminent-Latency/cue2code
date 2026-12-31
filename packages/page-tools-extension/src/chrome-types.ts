/** The page a message came from, as Chrome reports it. */
export type PageSender =
  | {
      url?: string;
      tab?: ChromeTab;
      id?: string;
      /** Different for every page load, also at the same address. */
      documentId?: string;
    }
  | undefined;

export type ChromePort = {
  name: string;
  sender?: PageSender;
  postMessage: (message: unknown) => void;
  disconnect: () => void;
  onMessage: {
    addListener: (cb: (message: unknown) => void) => void;
    removeListener: (cb: (message: unknown) => void) => void;
  };
  onDisconnect: {
    addListener: (cb: () => void) => void;
    removeListener: (cb: () => void) => void;
  };
};

export type ChromeStorageArea = {
  get: (
    keys?: string | string[] | Record<string, unknown> | null,
  ) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string | string[]) => Promise<void>;
};

export type ChromeStorageChanges = Record<
  string,
  { oldValue?: unknown; newValue?: unknown }
>;

type TabUpdateListener = (
  tabId: number,
  change: { status?: string; url?: string },
  tab: ChromeTab,
) => void;

type CssInjection = {
  target: { tabId: number };
  css: string;
  /** User styles win over everything the page sets. */
  origin: "USER";
};

export type ChromeTab = {
  id?: number;
  active?: boolean;
  windowId?: number;
  url?: string;
  title?: string;
  incognito?: boolean;
};

export type ChromeApi = {
  runtime: {
    id?: string;
    lastError?: { message?: string };
    sendMessage: <T = unknown>(message: unknown) => Promise<T>;
    connect: (connectInfo?: { name?: string }) => ChromePort;
    connectNative: (application: string) => ChromePort;
    getURL: (path: string) => string;
    openOptionsPage?: () => Promise<void>;
    getPlatformInfo?: () => Promise<unknown>;
    onMessage: {
      addListener: (
        cb: (
          message: unknown,
          sender: NonNullable<PageSender>,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ) => void;
    };
    onConnect: {
      addListener: (cb: (port: ChromePort) => void) => void;
    };
  };
  tabs: {
    /** The tab of the page or frame that asks. */
    getCurrent: () => Promise<ChromeTab | undefined>;
    /** Opens a port to the content scripts of one frame. */
    connect: (tabId: number, info: { name: string; frameId: number }) => ChromePort;
    onRemoved?: { addListener: (cb: (tabId: number) => void) => void };
    onUpdated?: {
      addListener: (cb: TabUpdateListener) => void;
      removeListener?: (cb: TabUpdateListener) => void;
    };
    sendMessage: <T = unknown>(
      tabId: number,
      message: unknown,
      options?: { documentId?: string },
    ) => Promise<T>;
    create?: (options: { url: string }) => Promise<ChromeTab>;
    update?: (tabId: number, change: { active?: boolean; url?: string }) => Promise<unknown>;
    reload?: (tabId: number) => Promise<void>;
    query?: (queryInfo: {
      active?: boolean;
      windowId?: number;
    }) => Promise<ChromeTab[]>;
    captureVisibleTab: (
      windowId: number | undefined,
      options: { format?: "jpeg" | "png"; quality?: number },
    ) => Promise<string>;
  };
  action: {
    onClicked: {
      addListener: (cb: (tab: ChromeTab) => void | Promise<void>) => void;
    };
    setBadgeText?: (details: { text: string; tabId?: number }) => Promise<void>;
    setBadgeBackgroundColor?: (details: {
      color: string;
      tabId?: number;
    }) => Promise<void>;
  };
  scripting: {
    executeScript: (injection: {
      target: { tabId: number; documentIds?: string[] };
      files?: string[];
      func?: (...args: string[]) => unknown;
      args?: string[];
      world?: "ISOLATED" | "MAIN";
    }) => Promise<{ result?: unknown; documentId?: string }[]>;
    insertCSS?: (injection: CssInjection) => Promise<void>;
    removeCSS?: (injection: CssInjection) => Promise<void>;
  };
  storage: {
    local: ChromeStorageArea;
    session?: ChromeStorageArea;
    onChanged?: {
      addListener: (
        cb: (changes: ChromeStorageChanges, areaName: string) => void,
      ) => void;
      removeListener: (
        cb: (changes: ChromeStorageChanges, areaName: string) => void,
      ) => void;
    };
  };
};

export function getChromeApi(): ChromeApi {
  const host = globalThis as { chrome?: ChromeApi };
  if (!host.chrome) {
    throw new Error("Chrome extension runtime API is unavailable.");
  }
  return host.chrome;
}
