export const EXTENSION_NAME = "Interactive Agentic UX Tools";
export const EXTENSION_VERSION = "0.1.0";
export const NATIVE_HOST_NAME = "com.page_tools.acp";
export const SETTINGS_PAGE = "options.html";

// Deterministic RSA-2048 SPKI public key so the unpacked Chrome extension
// always resolves to EXTENSION_ID for Native Messaging allowed_origins.
export const EXTENSION_PUBLIC_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAoay9wlYKuSs4lAJHWW/1vToTHj+zp9ecsaDMBshyCEm3RVlQyHoTQe72olwzUm2JKaWqTPD++eWlFG5XCBrirBEIy2Qmp9/I8WCEdRNy11l0xaXJLGdQ6mxcC/9Wy09ora5mY/KWezkPytFdoK6BNF9QH5S7WoVaYZfssNMTNUGPfdz7o3DKQWKULyA+931ve6kGVSgGXRvYaeI7PEkwvE+0MUWx1tm6IMew3QGjhadydZzHfSAWQ/9NWPfIAJxHPDYWmfv/IoqR+XopeYwlG9ohH6f4Q4pKE0tAmJ9bFTW1ZLzEWbs0uqErL6nEAtMr9re2BYvcL5EdPfwensAlPQIDAQAB";

export const EXTENSION_ID = "gijioihbcipojemjdpgkbhmfkfofaocb";

export function buildExtensionManifest() {
  return {
    manifest_version: 3,
    name: EXTENSION_NAME,
    version: EXTENSION_VERSION,
    description:
      "Inspect UI components, resolve React file:line source locations, drop pinned comments, and stream page feedback to local ACP or A2A AI agents.",
    minimum_chrome_version: "120",
    key: EXTENSION_PUBLIC_KEY,
    icons: {
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png",
    },
    action: {
      default_title: `Toggle ${EXTENSION_NAME}`,
      default_icon: {
        "16": "icons/icon-16.png",
        "32": "icons/icon-32.png",
        "48": "icons/icon-48.png",
        "128": "icons/icon-128.png",
      },
    },
    commands: {
      _execute_action: {
        suggested_key: {
          default: "Alt+Shift+P",
          mac: "Alt+Shift+P",
        },
        description: `Toggle ${EXTENSION_NAME} on the active tab`,
      },
    },
    permissions: [
      "activeTab",
      "scripting",
      "storage",
      // Keeps Chrome from evicting saved comments when the disk is low.
      "unlimitedStorage",
      "nativeMessaging",
    ],
    // Chrome takes pictures of a tab the user did not click the icon in only with this one.
    host_permissions: ["<all_urls>"],
    background: {
      service_worker: "background.js",
      type: "module",
    },
    options_ui: {
      page: SETTINGS_PAGE,
      open_in_tab: true,
    },
    // The tools put their text boxes in frames of this page, so sites cannot see the typing.
    // A site can load it too. It stays empty until the tools in that tab ask for it.
    web_accessible_resources: [
      { resources: ["field.html"], matches: ["<all_urls>"] },
    ],
    // Sites that isolate themselves only allow frames that send this.
    cross_origin_embedder_policy: { value: "require-corp" },
  };
}
