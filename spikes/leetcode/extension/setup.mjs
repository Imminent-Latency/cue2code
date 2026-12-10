import { PERMISSION_SCOPES } from "./permission-scopes.mjs";

const status = document.querySelector("#status");
for (const button of document.querySelectorAll("button[data-scope]")) {
  const scope = PERMISSION_SCOPES[button.dataset.scope];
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
