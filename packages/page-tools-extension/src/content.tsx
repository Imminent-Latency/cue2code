import { createRoot, type Root } from "react-dom/client";
import {
  PageToolsController,
  createCallbackTransport,
  createDesignWorkMode,
  createPageInspector,
} from "@cue2code/page-tools";
import { getChromeApi } from "./chrome-types";
import { OVERLAY_CSS } from "./overlay.css";
import { ExtensionOverlayApp } from "./overlay-ui";
import { fieldLinks } from "./private-field-link";
import { createMainWorldProbeHooks, type MainWorldProbeHooks } from "./probe-bridge";
import { captureRedactedScreenshot } from "./screenshot-redaction";
import {
  EXT_OVERLAY_HOST_ID,
  EXT_OVERLAY_SELECTOR,
  type BgResponse,
  type ContentCommand,
} from "./protocol";

const CONTENT_MOUNT_MARKER = "__pageToolsExtContentMounted__";
const CURSOR_STYLE_ID = "__page_tools_ext_cursor_css__";
const PICKING_BODY_CLASS = "pt-ext-picking";
const COMMENT_BODY_CLASS = "pt-ext-comment";
/** Chrome allows two tab captures per second. */
const CAPTURE_INTERVAL_MS = 550;
const KEYBOARD_EVENTS = [
  "keydown",
  "keypress",
  "keyup",
  "copy",
  "cut",
  "paste",
] as const;

const CURSOR_STYLE_TEXT = `
body.${PICKING_BODY_CLASS}, body.${PICKING_BODY_CLASS} * { cursor: crosshair !important; }
body.${COMMENT_BODY_CLASS}, body.${COMMENT_BODY_CLASS} * { cursor: crosshair !important; }
body.${PICKING_BODY_CLASS} #${EXT_OVERLAY_HOST_ID}, body.${COMMENT_BODY_CLASS} #${EXT_OVERLAY_HOST_ID} { cursor: default !important; }
`;

type MountedInstance = {
  toggle: () => void;
  open: () => void;
  close: (pageGone?: boolean) => void;
};

function notifyOverlayState(active: boolean) {
  try {
    void getChromeApi().runtime.sendMessage({
      type: "overlay_state",
      active,
    });
  } catch {
    /* Ignore if background worker is sleeping. */
  }
}

function waitTwoFrames(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  return promise;
}

function createContentOverlay(): MountedInstance {
  let active = false;
  let hostEl: HTMLDivElement | null = null;
  let cursorStyleEl: HTMLStyleElement | null = null;
  let reactRoot: Root | null = null;
  let detachWindow: (() => void) | null = null;
  let hostObserver: MutationObserver | null = null;
  let probeHooks: MainWorldProbeHooks | null = null;
  let controller: PageToolsController<
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    void
  > | null = null;

  const escapeHandlerRef = { current: () => false };

  let captureQueue: Promise<unknown> = Promise.resolve();
  let lastCaptureAt = 0;

  const takeCleanScreenshot = async (
    onBeforeCapture?: () => void,
  ): Promise<string> => {
    const wait = lastCaptureAt + CAPTURE_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const host = hostEl;
    if (!host) throw new Error("The tools were closed.");
    // Opacity, unlike visibility, keeps focus in the field the user is typing in.
    const opacity = host.style.opacity;
    host.style.opacity = "0";
    try {
      return await captureRedactedScreenshot(
        host,
        waitTwoFrames,
        async () => {
          if (document.hidden) {
            throw new Error("Tab changed during capture. Switch back and try again.");
          }
          lastCaptureAt = Date.now();
          const res: BgResponse = await getChromeApi().runtime.sendMessage({
            type: "capture_screenshot",
          });
          if (document.hidden) {
            throw new Error("Tab changed during capture. Switch back and try again.");
          }
          if (!res?.ok) {
            throw new Error(
              /activeTab/.test(res?.error ?? "")
                ? "Click the extension's toolbar icon to allow pictures of this page."
                : (res?.error ?? "Chrome could not capture this page."),
            );
          }
          const data = res.data;
          if (!data || typeof data !== "object" || !("dataUrl" in data) || typeof data.dataUrl !== "string") {
            throw new Error("Chrome returned no picture.");
          }
          return data.dataUrl;
        },
        onBeforeCapture,
      );
    } finally {
      host.style.opacity = opacity;
    }
  };

  // One at a time: overlapping captures would show the dock in each other's pictures.
  const captureCleanScreenshot = (
    onBeforeCapture?: () => void,
  ): Promise<string> => {
    const shot = captureQueue.then(() => takeCleanScreenshot(onBeforeCapture));
    captureQueue = shot.catch(() => {});
    return shot;
  };

  /** `pageGone` keeps the tab marked as open, so the background reopens it after a refresh. */
  const close = (pageGone = false) => {
    if (!active) return;
    active = false;
    if (!pageGone) notifyOverlayState(false);
    hostObserver?.disconnect();
    hostObserver = null;

    detachWindow?.();
    detachWindow = null;
    controller?.dispose();
    controller = null;
    probeHooks?.dispose();
    probeHooks = null;

    if (reactRoot) {
      reactRoot.unmount();
      reactRoot = null;
    }
    hostEl?.remove();
    hostEl = null;
    cursorStyleEl?.remove();
    cursorStyleEl = null;
    document.body?.classList.remove(PICKING_BODY_CLASS, COMMENT_BODY_CLASS);
  };

  const open = () => {
    if (active) return;
    active = true;

    const existingHost = document.getElementById(EXT_OVERLAY_HOST_ID);
    existingHost?.remove();
    document.getElementById(CURSOR_STYLE_ID)?.remove();

    cursorStyleEl = document.createElement("style");
    cursorStyleEl.id = CURSOR_STYLE_ID;
    cursorStyleEl.textContent = CURSOR_STYLE_TEXT;
    (document.head ?? document.documentElement).appendChild(cursorStyleEl);

    hostEl = document.createElement("div");
    hostEl.id = EXT_OVERLAY_HOST_ID;
    hostEl.setAttribute("data-page-tool-overlay", "true");
    document.documentElement.appendChild(hostEl);

    // Reloading the extension opens a new overlay that replaces this host, but this script
    // keeps running. Without a close, its shortcuts would swallow keys typed in the new dock.
    hostObserver = new MutationObserver(() => {
      if (!hostEl?.isConnected) close();
    });
    hostObserver.observe(document.documentElement, { childList: true });

    const shadow = hostEl.attachShadow({ mode: "closed" });
    // Outside the shadow root these events target a plain <div>, so a host page with global
    // hotkeys would not see that the user is typing. Our own shortcuts listen on window in
    // the capture phase and have already run by now.
    for (const type of KEYBOARD_EVENTS) {
      shadow.addEventListener(type, (e) => e.stopPropagation());
    }
    const styleEl = document.createElement("style");
    styleEl.textContent = OVERLAY_CSS;
    shadow.appendChild(styleEl);

    const mountNode = document.createElement("div");
    shadow.appendChild(mountNode);

    probeHooks = createMainWorldProbeHooks(document);
    const inspector = createPageInspector({
      overlaySelector: EXT_OVERLAY_SELECTOR,
      componentAttributes: [
        "data-page-tool-component",
        "data-report-region",
        "data-testid",
      ],
      frameworkInspector: probeHooks,
    });

    const nextController = new PageToolsController<
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
      void
    >({
      inspector,
      modes: [
        createDesignWorkMode({
          id: "workspace",
          defaultTool: "browse",
          tools: ["browse", "comment"],
        }),
      ],
      pickingBodyClass: PICKING_BODY_CLASS,
      commentBodyClass: COMMENT_BODY_CLASS,
      overlayRoot: shadow,
      onEscape: () => escapeHandlerRef.current(),
      transport: createCallbackTransport(
        async (): Promise<void> => {},
        "extension-noop",
      ),
    });
    controller = nextController;

    detachWindow = nextController.attachWindow(window, document);
    nextController.startMode("workspace");

    reactRoot = createRoot(mountNode);
    reactRoot.render(
      <ExtensionOverlayApp
        controller={nextController}
        inspector={inspector}
        overlayRoot={shadow}
        captureScreenshot={captureCleanScreenshot}
        onExit={() => close()}
        escapeHandlerRef={escapeHandlerRef}
      />,
    );

    notifyOverlayState(true);
  };

  const toggle = () => {
    if (active) close();
    else open();
  };

  return { toggle, open, close };
}

function bootstrapContentScript() {
  const win = window as unknown as Record<string, unknown>;
  if (win[CONTENT_MOUNT_MARKER]) {
    const existing = win[CONTENT_MOUNT_MARKER] as MountedInstance;
    existing.toggle();
    return;
  }

  const instance = createContentOverlay();
  win[CONTENT_MOUNT_MARKER] = instance;

  getChromeApi().runtime.onMessage.addListener((raw) => {
    if (!raw || typeof raw !== "object" || !("type" in raw)) return;
    const cmd = raw as ContentCommand;
    if (cmd.type === "toggle_overlay") {
      instance.toggle();
    } else if (cmd.type === "open_overlay") {
      instance.open();
      // The background forgets open tools whenever the tab reports loading.
      notifyOverlayState(true);
    }
  });

  getChromeApi().runtime.onConnect.addListener((port) => {
    fieldLinks.accept(port);
  });

  window.addEventListener("pagehide", () => {
    instance.close(true);
  });

  // Auto-open on first programmatic injection from toolbar icon click
  instance.open();
}

bootstrapContentScript();
