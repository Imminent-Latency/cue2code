import { AOC_LOGIN_URL, AocClient } from "./aoc-client.mjs";
import { AocBrowserSession, SystemsCheckBrowserSession } from "./browser-session.mjs";
import { permissionScope } from "./permission-scopes.mjs";
import { SYSTEMS_CHECK_LOGIN_URL, SystemsCheckClient } from "./systemscheck-client.mjs";

const manifest = chrome.runtime.getManifest();
const versionEl = document.querySelector("#version");
if (versionEl) {
  versionEl.textContent = `Installed version ${manifest.version}.`;
}

const status = document.querySelector("#status");
const puzzleStatus = document.querySelector("#puzzle-status");
const { permissions } = chrome;

for (const site of document.querySelectorAll("[data-scope]")) {
  const scope = permissionScope(site.dataset.scope, manifest);
  const hostPermission = { origins: scope.origins };
  const name = site.querySelector("h3").textContent;
  const badge = site.querySelector("[data-status]");
  const grant = site.querySelector("[data-grant]");
  const remove = site.querySelector("[data-remove]");
  let pending = false;
  let check = 0;

  function setControlsDisabled(disabled) {
    grant.disabled = disabled;
    remove.disabled = disabled;
  }

  async function refreshAccess() {
    const currentCheck = ++check;
    try {
      const [granted, hasHostPermission] = await Promise.all([
        permissions.contains(scope),
        permissions.contains(hostPermission),
      ]);
      if (currentCheck !== check) return;
      site.dataset.access = granted ? "granted" : "needed";
      badge.textContent = granted ? "Access granted" : "Access needed";
      grant.hidden = granted;
      remove.hidden = !hasHostPermission;
    } catch {
      if (currentCheck !== check) return;
      delete site.dataset.access;
      badge.textContent = "Couldn't check access";
      grant.hidden = false;
    }
    setControlsDisabled(pending);
  }

  async function changeAccess(event) {
    const button = event.currentTarget;
    const restoreFocus = document.activeElement === button;
    const isGrant = button === grant;

    pending = true;
    setControlsDisabled(true);
    status.textContent = "";
    try {
      // Request directly from the click so the browser can show its permission prompt.
      const changed = isGrant
        ? await permissions.request(scope)
        : await permissions.remove(hostPermission);
      if (!changed) {
        status.textContent = isGrant
          ? `${name} access wasn't granted.`
          : `Couldn't remove access for ${name}. Try again.`;
      }
    } catch {
      status.textContent = `Couldn't update access for ${name}. Try again.`;
    } finally {
      pending = false;
      await refreshAccess();
      if (restoreFocus && (document.activeElement === document.body || document.activeElement === button)) {
        (grant.hidden ? remove : grant).focus();
      }
    }
  }

  grant.addEventListener("click", changeAccess);
  remove.addEventListener("click", changeAccess);
  permissions.onAdded.addListener(refreshAccess);
  permissions.onRemoved.addListener(refreshAccess);
  void refreshAccess();
}

const noCookies = { get: async () => null, isAvailable: () => false };
const PUZZLE_CLIENTS = {
  aoc: {
    loginUrl: AOC_LOGIN_URL,
    createClient: () => new AocClient(new AocBrowserSession({ cookies: noCookies })),
  },
  systemscheck: {
    loginUrl: SYSTEMS_CHECK_LOGIN_URL,
    createClient: () => new SystemsCheckClient(new SystemsCheckBrowserSession({ cookies: noCookies })),
  },
};

const MAX_AUTH_POLL_MS = 180_000;
const AUTH_POLL_INTERVAL_MS = 2_500;

for (const row of document.querySelectorAll("[data-puzzle]")) {
  const key = row.dataset.puzzle;
  const spec = PUZZLE_CLIENTS[key];
  if (!spec) continue;
  const scope = permissionScope(key, manifest);
  const name = row.querySelector("h3").textContent;
  const badge = row.querySelector("[data-status]");
  const grant = row.querySelector("[data-grant]");
  const signin = row.querySelector("[data-signin]");
  const client = spec.createClient();
  let pending = false;
  let check = 0;
  let activePopupId = null;
  let pollTimer = null;

  function setDisabled(disabled) {
    grant.disabled = disabled;
    signin.disabled = disabled;
  }

  function stopAuthWatch() {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  async function closeActivePopup() {
    if (activePopupId === null || !chrome.windows?.remove) return;
    const id = activePopupId;
    activePopupId = null;
    try {
      await chrome.windows.remove(id);
    } catch {
      /* Window may already be closed. */
    }
  }

  async function refreshPuzzle() {
    const currentCheck = ++check;
    let granted = false;
    try {
      granted = await permissions.contains(scope);
    } catch {
      granted = false;
    }
    if (currentCheck !== check) return false;

    if (!granted) {
      row.dataset.access = "needed";
      badge.textContent = "Access needed";
      grant.hidden = false;
      signin.hidden = true;
      setDisabled(pending);
      return false;
    }

    grant.hidden = true;
    try {
      const info = await client.status();
      if (currentCheck !== check) return false;
      if (info?.isSignedIn) {
        row.dataset.access = "granted";
        badge.textContent = info.username ? `Signed in as ${info.username}` : "Signed in";
        signin.hidden = true;
        stopAuthWatch();
        await closeActivePopup();
        setDisabled(pending);
        return true;
      }
      row.dataset.access = "signed-out";
      badge.textContent = "Not signed in";
      signin.hidden = false;
    } catch {
      if (currentCheck !== check) return false;
      row.dataset.access = "signed-out";
      badge.textContent = "Couldn't check sign-in";
      signin.hidden = false;
    }
    setDisabled(pending);
    return false;
  }

  async function requestPuzzleAccess() {
    pending = true;
    setDisabled(true);
    if (puzzleStatus) puzzleStatus.textContent = "";
    try {
      const changed = await permissions.request(scope);
      if (!changed && puzzleStatus) {
        puzzleStatus.textContent = `${name} access wasn't granted.`;
      }
    } catch {
      if (puzzleStatus) puzzleStatus.textContent = `Couldn't allow access for ${name}. Try again.`;
    } finally {
      pending = false;
      await refreshPuzzle();
    }
  }

  function startAuthWatch() {
    stopAuthWatch();
    const deadline = Date.now() + MAX_AUTH_POLL_MS;
    const tick = async () => {
      if (Date.now() > deadline) {
        stopAuthWatch();
        return;
      }
      const signedIn = await refreshPuzzle();
      if (!signedIn && Date.now() <= deadline) {
        pollTimer = setTimeout(() => {
          void tick();
        }, AUTH_POLL_INTERVAL_MS);
      }
    };
    pollTimer = setTimeout(() => {
      void tick();
    }, AUTH_POLL_INTERVAL_MS);
  }

  async function openSignIn() {
    if (puzzleStatus) puzzleStatus.textContent = "";
    await closeActivePopup();
    if (chrome.windows?.create) {
      try {
        const win = await chrome.windows.create({
          url: spec.loginUrl,
          type: "popup",
          focused: true,
          width: 520,
          height: 700,
        });
        activePopupId = Number.isInteger(win?.id) ? win.id : null;
        startAuthWatch();
        return;
      } catch {
        /* Fallback to standard tab if popup creation is unavailable. */
      }
    }
    window.open(spec.loginUrl, "_blank", "noopener,noreferrer");
    startAuthWatch();
  }

  grant.addEventListener("click", () => {
    void requestPuzzleAccess();
  });
  signin.addEventListener("click", () => {
    void openSignIn();
  });
  permissions.onAdded.addListener(() => {
    void refreshPuzzle();
  });
  permissions.onRemoved.addListener(() => {
    void refreshPuzzle();
  });
  window.addEventListener("focus", () => {
    void refreshPuzzle();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void refreshPuzzle();
    }
  });
  void refreshPuzzle();
}
