import { permissionScope } from "./permission-scopes.mjs";

const manifest = chrome.runtime.getManifest();
const versionEl = document.querySelector("#version");
if (versionEl) {
  versionEl.textContent = `Installed version ${manifest.version}.`;
}

const status = document.querySelector("#status");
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
      badge.textContent = "Couldn’t check access";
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
          ? `${name} access wasn’t granted.`
          : `Couldn’t remove access for ${name}. Try again.`;
      }
    } catch {
      status.textContent = `Couldn’t update access for ${name}. Try again.`;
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
