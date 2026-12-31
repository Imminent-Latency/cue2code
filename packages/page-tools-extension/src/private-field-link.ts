import type { ChromePort } from "./chrome-types";

/** The page of the extension that holds one text box. */
export const FIELD_PAGE = "field.html";
const FIELD_PORT = "private-field:";

/** How the box looks. It cannot see the dock's styles from inside its frame. */
export type FieldLook = {
  color: string;
  hintColor: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  /** The same as around the frame, or Chrome paints an opaque background. */
  colorScheme: string;
};

export type FieldSetup = {
  label: string;
  placeholder: string;
  multiline: boolean;
  /** The key that submits. In a multiline box, `mod-enter` leaves Enter for new lines. */
  submitOn: "enter" | "mod-enter";
  disabled: boolean;
  readOnly: boolean;
  maxLength: number | null;
  look: FieldLook;
};

export type ToField =
  | { type: "setup"; setup: FieldSetup }
  | { type: "value"; value: string }
  | { type: "focus"; selectAll: boolean };

export type FromField =
  | { type: "input"; value: string }
  | { type: "submit" }
  | { type: "escape" }
  | { type: "toggle-layout" }
  | { type: "focus" }
  | { type: "blur" }
  /** What the text needs, so the frame can grow with it. */
  | { type: "height"; height: number };

export function fieldPortName(token: string): string {
  return FIELD_PORT + token;
}

/**
 * Boxes of this page that wait for their frame. The page can load the frame's address too, so
 * a frame only gets text when it knows the token of a box, and each box takes one frame.
 */
export class FieldLinks {
  private readonly waiting = new Map<string, (port: ChromePort) => void>();

  expect(token: string, onPort: (port: ChromePort) => void): () => void {
    this.waiting.set(token, onPort);
    return () => {
      this.waiting.delete(token);
    };
  }

  /** Returns false for a port that is not from a box, which is somebody else's. */
  accept(port: ChromePort): boolean {
    if (!port.name.startsWith(FIELD_PORT)) return false;
    const token = port.name.slice(FIELD_PORT.length);
    const onPort = this.waiting.get(token);
    if (!onPort) {
      port.disconnect();
      return true;
    }
    this.waiting.delete(token);
    onPort(port);
    return true;
  }
}

export const fieldLinks = new FieldLinks();
