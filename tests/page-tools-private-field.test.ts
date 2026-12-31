import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChromePort } from "../packages/page-tools-extension/src/chrome-types";
import {
  FieldLinks,
  fieldPortName,
} from "../packages/page-tools-extension/src/private-field-link";

function fakePort(name: string) {
  const state = { disconnected: false };
  const port: ChromePort = {
    name,
    postMessage: () => {},
    disconnect: () => {
      state.disconnected = true;
    },
    onMessage: { addListener: () => {}, removeListener: () => {} },
    onDisconnect: { addListener: () => {}, removeListener: () => {} },
  };
  return { port, state };
}

test("a text box takes one frame that knows its token, and every other frame stays empty", () => {
  const links = new FieldLinks();
  const paired: ChromePort[] = [];
  links.expect("token-a", (port) => paired.push(port));

  // A site can load the frame's page itself, but it can only guess the token.
  const guess = fakePort(fieldPortName("token-b"));
  assert.equal(links.accept(guess.port), true);
  assert.equal(guess.state.disconnected, true);

  const real = fakePort(fieldPortName("token-a"));
  links.accept(real.port);
  assert.deepEqual(paired, [real.port]);
  assert.equal(real.state.disconnected, false);

  // The address of the frame can be read later, when its token is used up.
  const copy = fakePort(fieldPortName("token-a"));
  links.accept(copy.port);
  assert.deepEqual(paired, [real.port]);
  assert.equal(copy.state.disconnected, true);
});

test("a closed box takes no frame, and ports for other uses are left alone", () => {
  const links = new FieldLinks();
  const forget = links.expect("token-a", () => assert.fail("The box is closed."));
  forget();
  const late = fakePort(fieldPortName("token-a"));
  links.accept(late.port);
  assert.equal(late.state.disconnected, true);

  const other = fakePort("something-else");
  assert.equal(links.accept(other.port), false);
  assert.equal(other.state.disconnected, false);
});
