import { CircleQuestionMark } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeTooltip } from "./dock-layout";

const TOOLTIP_ID = "pt-tooltip";
const SHOW_DELAY_MS = 400;
/** Moving on to the next control within this time needs no new wait. */
const WARM_MS = 400;

type Tip = { target: HTMLElement; name: string; detail?: string; keys?: string };

/** Explains a control on hover and keyboard focus. Spread it on the control. */
export function tip(name: string, detail?: string, keys?: string) {
  return {
    "data-tip": name,
    ...(detail ? { "data-tip-detail": detail } : {}),
    ...(keys ? { "data-tip-keys": keys } : {}),
  };
}

function readTip(event: Event): Tip | null {
  const [origin] = event.composedPath();
  const target =
    origin instanceof Element ? origin.closest<HTMLElement>("[data-tip]") : null;
  const { tip: name, tipDetail: detail, tipKeys: keys } = target?.dataset ?? {};
  return target && name ? { target, name, detail, keys } : null;
}

/** Shows the tips of every control under `root`, one at a time. */
export function TooltipLayer({ root }: { root: ShadowRoot | Document }) {
  const [shown, setShown] = useState<Tip | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: HTMLElement | null = null;
    let isOpen = false;
    let closedAt = 0;

    const hide = () => {
      clearTimeout(timer);
      if (isOpen) closedAt = Date.now();
      isOpen = false;
      setShown(null);
    };
    const show = (next: Tip | null) => {
      // Moving inside one control, or back onto one that was just used, changes nothing.
      if ((next?.target ?? null) === current) return;
      hide();
      current = next?.target ?? null;
      if (!next) return;
      const wait = Date.now() - closedAt < WARM_MS ? 0 : SHOW_DELAY_MS;
      timer = setTimeout(() => {
        if (!next.target.isConnected) return;
        isOpen = true;
        setShown(next);
      }, wait);
    };
    const onPointerOver = (event: Event) => {
      if ((event as PointerEvent).pointerType !== "touch") show(readTip(event));
    };
    const onPointerOut = (event: Event) => {
      // Leaving for the page fires no pointerover in here.
      if (!root.contains((event as PointerEvent).relatedTarget as Node | null)) show(null);
    };
    const onFocusIn = (event: Event) => {
      const next = readTip(event);
      if (next?.target.matches(":focus-visible")) show(next);
    };
    const onFocusOut = () => show(null);

    // Using a control or typing puts the tip away until the pointer comes back.
    const listeners: [string, (event: Event) => void][] = [
      ["pointerover", onPointerOver],
      ["pointerout", onPointerOut],
      ["focusin", onFocusIn],
      ["focusout", onFocusOut],
      ["pointerdown", hide],
      ["keydown", hide],
      ["wheel", hide],
    ];
    for (const [type, listener] of listeners) {
      root.addEventListener(type, listener, { capture: true, passive: true });
    }
    return () => {
      clearTimeout(timer);
      for (const [type, listener] of listeners) root.removeEventListener(type, listener, true);
    };
  }, [root]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || !shown) return;
    const { target } = shown;
    // Opened again each time, so it is above a menu that opened later.
    box.showPopover();
    const { left, top } = placeTooltip(
      target.getBoundingClientRect(),
      { width: box.offsetWidth, height: box.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      target.closest(".pt-menu") !== null,
    );
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    target.setAttribute("aria-describedby", TOOLTIP_ID);
    return () => {
      target.removeAttribute("aria-describedby");
      box.hidePopover();
    };
  }, [shown]);

  return (
    <div ref={boxRef} id={TOOLTIP_ID} role="tooltip" popover="manual" className="pt-tooltip">
      {shown && (
        <>
          <span className="pt-tooltip-head">
            <strong>{shown.name}</strong>
            {shown.keys && <kbd>{shown.keys}</kbd>}
          </span>
          {shown.detail && <span className="pt-tooltip-detail">{shown.detail}</span>}
        </>
      )}
    </div>
  );
}

/** A question mark next to a setting whose name does not say enough. */
export function HelpTip({ name, detail }: { name: string; detail: string }) {
  return (
    <button type="button" className="pt-help" aria-label={`About ${name}`} {...tip(name, detail)}>
      <CircleQuestionMark size={13} />
    </button>
  );
}

export const TOOLTIP_CSS = `
.pt-tooltip {
  position: fixed;
  inset: auto;
  width: max-content;
  max-width: 260px;
  margin: 0;
  padding: 7px 10px;
  border: 1px solid var(--pt-line-strong);
  border-radius: 8px;
  background: var(--pt-panel);
  color: var(--pt-text);
  box-shadow: 0 8px 24px var(--pt-shadow);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  pointer-events: none;
}
/* Pictures of the page hide the tools with opacity, which does not reach the top layer. */
:host([style*="opacity: 0"]) .pt-tooltip {
  display: none;
}
.pt-tooltip-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.pt-tooltip-head strong {
  font-weight: 500;
}
.pt-tooltip-head kbd {
  flex-shrink: 0;
  color: var(--pt-muted);
  font-family: inherit;
}
.pt-tooltip-detail {
  display: block;
  color: var(--pt-text-2);
}
.pt-help {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--pt-muted);
  cursor: help;
}
.pt-help:hover {
  background: var(--pt-hover);
  color: var(--pt-text);
}
.pt-help:focus-visible {
  outline: 2px solid var(--pt-accent);
  outline-offset: 1px;
}
`;
