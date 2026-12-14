import { permissionScope } from "./permission-scopes.mjs";

document.querySelector("#version").textContent = `Installed version ${chrome.runtime.getManifest().version}.`;

const status = document.querySelector("#status");
for (const button of document.querySelectorAll("button[data-scope]")) {
  const scope = permissionScope(button.dataset.scope, chrome.runtime.getManifest());
  const label = button.textContent.replace("Connect ", "");
  function showAccess(granted) {
    button.disabled = granted;
    button.textContent = granted ? `${label} access enabled` : `Connect ${label}`;
  }
  showAccess(await chrome.permissions.contains(scope));
  button.addEventListener("click", async () => {
    try {
      const granted = await chrome.permissions.request(scope);
      showAccess(granted);
      status.textContent = granted ? `Access granted for ${label}.` : `You can connect ${label} here later.`;
    } catch (error) {
      status.textContent = error.message;
    }
  });
}
