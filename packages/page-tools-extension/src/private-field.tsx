import {
  createContext,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { randomId } from "@cue2code/page-tools";
import { getChromeApi, type ChromePort } from "./chrome-types";
import {
  FIELD_PAGE,
  fieldLinks,
  type FieldLook,
  type FieldSetup,
  type FromField,
  type ToField,
} from "./private-field-link";

export type PrivateFieldHandle = { focus: () => void };

/** Keys that belong to the tools. While a box has the focus, the window never gets them. */
export const FieldKeysContext = createContext<{
  onEscape: () => void;
  onToggleLayout: () => void;
}>({ onEscape: () => {}, onToggleLayout: () => {} });

function readLook(frame: HTMLIFrameElement): FieldLook {
  const style = getComputedStyle(frame);
  return {
    color: style.color,
    hintColor: style.getPropertyValue("--pt-field-hint").trim() || style.color,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    lineHeight: style.lineHeight,
    colorScheme: style.colorScheme,
  };
}

/** A text box that the inspected page cannot listen to. Use it for everything the user types. */
export function PrivateField({
  className,
  style,
  label,
  placeholder = "",
  value,
  onChange,
  onSubmit,
  onBlur,
  /** Instead of what Escape does everywhere else in the tools. */
  onEscape,
  multiline = false,
  submitOn = "enter",
  /** A multiline box grows with its text between these heights. */
  heights,
  disabled = false,
  readOnly = false,
  maxLength,
  autoFocus = false,
  selectOnFocus = false,
  ref,
}: {
  className: string;
  style?: CSSProperties;
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  onBlur?: () => void;
  onEscape?: () => void;
  multiline?: boolean;
  submitOn?: FieldSetup["submitOn"];
  heights?: readonly [min: number, max: number];
  disabled?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  autoFocus?: boolean;
  selectOnFocus?: boolean;
  ref?: Ref<PrivateFieldHandle>;
}) {
  const keys = useContext(FieldKeysContext);
  const [token] = useState(randomId);
  const [ready, setReady] = useState(false);
  const [focused, setFocused] = useState(false);
  const [textHeight, setTextHeight] = useState(0);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const portRef = useRef<ChromePort | null>(null);
  /** What the frame has, so its own typing is never sent back over what came after it. */
  const frameValueRef = useRef("");
  const sentSetupRef = useRef("");
  const wantsFocusRef = useRef(autoFocus);

  const post = (message: ToField) => portRef.current?.postMessage(message);
  const focus = () => {
    if (!portRef.current) {
      wantsFocusRef.current = true;
      return;
    }
    frameRef.current?.focus({ preventScroll: true });
    post({ type: "focus", selectAll: selectOnFocus });
  };
  useImperativeHandle(ref, () => ({ focus }));

  const handlers = { onChange, onSubmit, onBlur, onEscape: onEscape ?? keys.onEscape, keys, focus };
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useLayoutEffect(() => {
    const forget = fieldLinks.expect(token, (port) => {
      portRef.current = port;
      port.onMessage.addListener((raw) => {
        const message = raw as FromField;
        const now = handlersRef.current;
        if (message.type === "input") {
          frameValueRef.current = message.value;
          // A submit can be the very next message, and it must see this text.
          flushSync(() => now.onChange(message.value));
        } else if (message.type === "submit") now.onSubmit?.();
        else if (message.type === "escape") now.onEscape();
        else if (message.type === "toggle-layout") now.keys.onToggleLayout();
        else if (message.type === "height") setTextHeight(message.height);
        else {
          setFocused(message.type === "focus");
          if (message.type === "blur") now.onBlur?.();
        }
      });
      setReady(true);
    });
    return () => {
      forget();
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, [token]);

  // The look follows the theme, which changes without a prop of this box.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!ready || !frame) return;
    const setup: FieldSetup = {
      label,
      placeholder,
      multiline,
      submitOn,
      disabled,
      readOnly,
      maxLength: maxLength ?? null,
      look: readLook(frame),
    };
    const key = JSON.stringify(setup);
    if (key !== sentSetupRef.current) {
      sentSetupRef.current = key;
      post({ type: "setup", setup });
    }
    if (value !== frameValueRef.current) {
      frameValueRef.current = value;
      post({ type: "value", value });
    }
    if (wantsFocusRef.current) {
      wantsFocusRef.current = false;
      handlersRef.current.focus();
    }
  });

  return (
    <iframe
      ref={frameRef}
      className={`pt-private-field ${className}${focused ? " is-focused" : ""}${ready ? "" : " is-loading"}`}
      style={{
        ...style,
        ...(heights
          ? { height: Math.max(heights[0], Math.min(heights[1], textHeight)) }
          : {}),
      }}
      title={label}
      src={`${getChromeApi().runtime.getURL(FIELD_PAGE)}#${token}`}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}
