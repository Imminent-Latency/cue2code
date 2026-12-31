import { getChromeApi } from "./chrome-types";
import { fieldPortName, type FieldSetup, type FromField, type ToField } from "./private-field-link";

/**
 * One text box in a frame of the extension. The inspected page sees every key and paste in its
 * own document, even inside a closed shadow root, but nothing that happens in here.
 */
async function connectField() {
  const chromeApi = getChromeApi();
  const token = location.hash.slice(1);
  const tab = await chromeApi.tabs.getCurrent();
  if (!token || tab?.id === undefined) return;
  // Straight to the tools in this tab's page. The page itself cannot open or read this port.
  const port = chromeApi.tabs.connect(tab.id, { name: fieldPortName(token), frameId: 0 });
  const send = (message: FromField) => port.postMessage(message);

  let box: HTMLInputElement | HTMLTextAreaElement | null = null;
  let setup: FieldSetup | null = null;

  const reportHeight = () => {
    if (!(box instanceof HTMLTextAreaElement)) return;
    box.style.height = "0";
    send({ type: "height", height: box.scrollHeight });
    box.style.height = "100%";
  };

  const createBox = (multiline: boolean) => {
    const el = document.createElement(multiline ? "textarea" : "input");
    el.addEventListener("input", () => {
      send({ type: "input", value: el.value });
      reportHeight();
    });
    el.addEventListener("focus", () => send({ type: "focus" }));
    el.addEventListener("blur", () => send({ type: "blur" }));
    document.body.append(el);
    return el;
  };

  const apply = (next: FieldSetup) => {
    setup = next;
    box ??= createBox(next.multiline);
    box.setAttribute("aria-label", next.label);
    box.placeholder = next.placeholder;
    box.disabled = next.disabled;
    box.readOnly = next.readOnly;
    if (next.maxLength !== null) box.maxLength = next.maxLength;
    const { colorScheme, color, hintColor, fontFamily, fontSize, fontWeight, lineHeight } =
      next.look;
    const root = document.documentElement.style;
    root.colorScheme = colorScheme;
    root.setProperty("--hint", hintColor);
    Object.assign(root, { color, fontFamily, fontSize, fontWeight, lineHeight });
    reportHeight();
  };

  port.onMessage.addListener((raw) => {
    const message = raw as ToField;
    if (message.type === "setup") {
      apply(message.setup);
    } else if (!box) {
      return;
    } else if (message.type === "value") {
      box.value = message.value;
      reportHeight();
    } else {
      window.focus();
      box.focus();
      if (message.selectAll) box.select();
    }
  });
  // The tools closed, or this frame does not belong to them.
  port.onDisconnect.addListener(() => box?.remove());

  window.addEventListener("keydown", (e) => {
    if (!e.isTrusted || !setup || e.isComposing || e.keyCode === 229) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      e.preventDefault();
      send({ type: "escape" });
    } else if (e.code === "Period" && e.shiftKey && mod && !e.altKey) {
      e.preventDefault();
      send({ type: "toggle-layout" });
    } else if (
      e.key === "Enter" && !setup.disabled && !setup.readOnly &&
      (setup.submitOn === "mod-enter" ? mod : !setup.multiline || !e.shiftKey)
    ) {
      e.preventDefault();
      send({ type: "submit" });
    }
  });
  new ResizeObserver(reportHeight).observe(document.documentElement);
}

void connectField();
