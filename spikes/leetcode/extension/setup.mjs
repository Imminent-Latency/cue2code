import { permissionScope } from "./permission-scopes.mjs";

const manifest = chrome.runtime.getManifest();
const versionEl = document.querySelector("#version");
if (versionEl) {
  versionEl.textContent = `Installed version ${manifest.version}.`;
}

const extensionIdEl = document.querySelector("#extension-id");
if (extensionIdEl) {
  extensionIdEl.textContent = chrome.runtime.id || "unavailable";
}

const status = document.querySelector("#status");
const { permissions } = chrome;

const tabs = [...document.querySelectorAll('[role="tab"][data-tab]')];
const panels = [...document.querySelectorAll('[role="tabpanel"][data-panel]')];
const SETUP_TAB_TTL_MS = 15_000;

function isValidTab(tabId) {
  return tabs.some((tab) => tab.dataset.tab === tabId);
}

function tabFromHash() {
  const raw = window.location.hash.replace(/^#/, "").trim();
  return isValidTab(raw) ? raw : null;
}

function activateTab(tabId, { focus = false, updateHash = false } = {}) {
  if (!isValidTab(tabId)) return;
  for (const tab of tabs) {
    const selected = tab.dataset.tab === tabId;
    tab.setAttribute("aria-selected", selected ? "true" : "false");
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  }
  for (const panel of panels) {
    panel.hidden = panel.dataset.panel !== tabId;
  }
  if (updateHash && window.location.hash !== `#${tabId}`) {
    window.history.replaceState(null, "", `#${tabId}`);
  }
}

for (const tab of tabs) {
  tab.addEventListener("click", () => {
    activateTab(tab.dataset.tab, { updateHash: true });
  });
  tab.addEventListener("keydown", (event) => {
    const idx = tabs.indexOf(tab);
    let nextIdx = -1;
    if (event.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = tabs.length - 1;
    if (nextIdx >= 0) {
      event.preventDefault();
      activateTab(tabs[nextIdx].dataset.tab, { focus: true, updateHash: true });
    }
  });
}

window.addEventListener("hashchange", () => {
  const next = tabFromHash();
  if (next) activateTab(next);
});

async function applyStoredTabHint() {
  const hashTab = tabFromHash();
  if (hashTab) {
    activateTab(hashTab);
    return;
  }
  try {
    const stored = await chrome.storage?.local?.get?.(["setupTab", "setupTabAt"]);
    const tabId = stored?.setupTab;
    const setAt = typeof stored?.setupTabAt === "number" ? stored.setupTabAt : 0;
    if (isValidTab(tabId) && Date.now() - setAt <= SETUP_TAB_TTL_MS) {
      activateTab(tabId);
    }
    if (stored && ("setupTab" in stored || "setupTabAt" in stored)) {
      await chrome.storage?.local?.remove?.(["setupTab", "setupTabAt"]);
    }
  } catch {
    // Ignore storage read failures in restricted contexts.
  }
}

chrome.storage?.onChanged?.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  const tabId = changes?.setupTab?.newValue;
  if (isValidTab(tabId)) {
    activateTab(tabId);
    void chrome.storage?.local?.remove?.(["setupTab", "setupTabAt"]).catch(() => {});
  }
});

void applyStoredTabHint();

const manifestPermissions = new Set([
  ...(manifest.permissions ?? []),
  ...(manifest.optional_permissions ?? []),
]);

for (const site of document.querySelectorAll("[data-scope]")) {
  const scopeName = site.dataset.scope;
  const scope = permissionScope(scopeName, manifest);
  const name = site.querySelector("h3").textContent;
  const badge = site.querySelector("[data-status]");
  const grant = site.querySelector("[data-grant]");
  const remove = site.querySelector("[data-remove]");

  const missingManifestPermission =
    !scope ||
    (!scope.origins?.length &&
      (scope.permissions ?? []).some((perm) => !manifestPermissions.has(perm)));

  if (missingManifestPermission) {
    site.dataset.access = "unsupported";
    badge.textContent = "Chromium only";
    grant.hidden = true;
    remove.hidden = true;
    grant.disabled = true;
    remove.disabled = true;
    if (scopeName === "nativeMessaging") {
      const companionSummary = document.querySelector("#companion-summary");
      const companionInstall = document.querySelector("#companion-install");
      if (companionSummary) {
        companionSummary.textContent =
          "Local coding agents (ACP) require a desktop Chromium browser (Chrome, Edge, or Brave). Local Ollama works in Firefox.";
      }
      if (companionInstall) {
        companionInstall.hidden = true;
      }
    }
    continue;
  }

  const removableScope = scope.origins?.length ? { origins: scope.origins } : scope;
  let pending = false;
  let check = 0;

  function setControlsDisabled(disabled) {
    grant.disabled = disabled;
    remove.disabled = disabled;
  }

  async function refreshAccess() {
    const currentCheck = ++check;
    try {
      const [granted, canRemove] = await Promise.all([
        permissions.contains(scope),
        permissions.contains(removableScope),
      ]);
      if (currentCheck !== check) return;
      site.dataset.access = granted ? "granted" : "needed";
      badge.textContent = granted ? "Access granted" : "Access needed";
      grant.hidden = granted;
      remove.hidden = !canRemove;
    } catch {
      if (currentCheck !== check) return;
      delete site.dataset.access;
      badge.textContent = "Couldn't check access";
      grant.hidden = false;
      remove.hidden = true;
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
        : await permissions.remove(removableScope);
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
