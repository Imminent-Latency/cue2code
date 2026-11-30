import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_TOAST_DURATION_MS,
  OverlayToast,
  TOAST_RING_CIRCUMFERENCE,
  ToastStack,
  toastRingDashOffset,
} from "../components/overlay-toast";

test("toastRingDashOffset depletes smoothly from 0 to circumference with 15s default duration", () => {
  assert.equal(DEFAULT_TOAST_DURATION_MS, 15_000);
  assert.equal(toastRingDashOffset(1), 0);
  assert.equal(
    toastRingDashOffset(0.5),
    Number((TOAST_RING_CIRCUMFERENCE * 0.5).toFixed(2)),
  );
  assert.equal(toastRingDashOffset(0), Number(TOAST_RING_CIRCUMFERENCE.toFixed(2)));
  assert.equal(toastRingDashOffset(1.5), 0);
  assert.equal(
    toastRingDashOffset(-0.2),
    Number(TOAST_RING_CIRCUMFERENCE.toFixed(2)),
  );
});

test("OverlayToast renders floating status/alert variants with circular progress ring", () => {
  const successHtml = renderToStaticMarkup(
    createElement(ToastStack, {
      children: createElement(OverlayToast, {
        variant: "success",
        dismissLabel: "Dismiss notification",
        onDismiss: () => {},
        children: "Accepted. Attempt saved.",
      }),
    }),
  );
  assert.match(successHtml, /class="toast-stack"/);
  assert.match(successHtml, /class="overlay-toast is-success"/);
  assert.match(successHtml, /role="status"/);
  assert.match(successHtml, /aria-label="Dismiss notification"/);
  assert.match(successHtml, /class="overlay-toast-ring-progress"/);
  assert.match(
    successHtml,
    new RegExp(`stroke-dasharray="${TOAST_RING_CIRCUMFERENCE}"`),
  );
  assert.match(successHtml, /stroke-dashoffset="0"/);
  assert.match(successHtml, /Accepted\. Attempt saved\./);

  const errorHtml = renderToStaticMarkup(
    createElement(OverlayToast, {
      variant: "error",
      dismissLabel: "Dismiss error",
      onDismiss: () => {},
      children: "Request failed.",
    }),
  );
  assert.match(errorHtml, /class="overlay-toast is-error"/);
  assert.match(errorHtml, /role="alert"/);
  assert.match(errorHtml, /aria-label="Dismiss error"/);
  assert.match(errorHtml, /Request failed\./);
});

test("workspace wires error and notice into floating ToastStack overlays", () => {
  const wsSource = readFileSync("components/workspace.tsx", "utf8");
  assert.match(wsSource, /<ToastStack>/);
  assert.match(wsSource, /<OverlayToast[\s\S]*variant="error"/);
  assert.match(wsSource, /<OverlayToast[\s\S]*variant="success"/);
});
