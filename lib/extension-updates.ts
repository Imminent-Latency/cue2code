import { bridge, DEV_EXTENSION_ID, getActiveExtensionId, isDesktopFirefox } from "./browser";
import { isBridgeVersionAtLeast } from "./leetcode-bridge";
import { EXTENSION_RELEASES_URL } from "./extension-setup";

const FIREFOX_ADDON_ID = "bridge@cue2code.com";
const GITHUB_RELEASE_API = "https://api.github.com/repos/Imminent-Latency/cue2code/releases?per_page=30";
const MOZILLA_ADDON_API = `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(FIREFOX_ADDON_ID)}/`;
const VERSION_PATTERN = /^\d+(?:\.\d+){1,3}$/;

type Channel = "chromium-store" | "firefox-store" | "chromium-manual" | "firefox-manual";
export type ExtensionUpdate = {
  channel: Channel;
  installed: string;
  available?: string;
  status: "available" | "current" | "managed" | "unknown";
  href?: string;
};

export const FIREFOX_UPDATE_HELP = "https://support.mozilla.org/en-US/kb/how-update-add-ons";
export const CHROMIUM_UPDATE_HELP = "https://support.google.com/chrome/answer/2664769";

type Release = {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets: { name: string }[];
};

export function latestManualRelease(releases: Release[], firefox: boolean) {
  const suffix = firefox ? "firefox" : "sideload";
  let latest: { version: string; href: string } | undefined;
  for (const release of releases) {
    const match = /^ext-v(\d+\.\d+\.\d+)$/.exec(release.tag_name);
    if (!match || release.draft || release.prerelease) continue;
    const [, version] = match;
    const file = `cue2code-bridge-v${version}-${suffix}.zip`;
    if (!release.assets?.some((asset) => asset.name === file)) continue;
    if (!latest || isBridgeVersionAtLeast(version, latest.version)) {
      latest = { version, href: `${EXTENSION_RELEASES_URL}/download/ext-v${version}/${file}` };
    }
  }
  return latest;
}

async function fetchJson(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8_000), credentials: "omit" });
  if (!response.ok) throw new Error("Extension release lookup failed");
  return response.json();
}

export async function getFirefoxStoreListing() {
  try {
    const addon = await fetchJson(MOZILLA_ADDON_API);
    return addon.guid === FIREFOX_ADDON_ID && typeof addon.slug === "string" && addon.current_version
      ? `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(addon.slug)}/`
      : undefined;
  } catch {
    return undefined;
  }
}

function installationChannel(firefox: boolean, installType: string | undefined): Channel {
  if (firefox) return installType === "normal" ? "firefox-store" : "firefox-manual";
  if (installType === "development" || getActiveExtensionId() === DEV_EXTENSION_ID) return "chromium-manual";
  return "chromium-store";
}

export async function checkExtensionUpdate(reportedVersion: string, checkBrowser = false): Promise<ExtensionUpdate> {
  // Installed 0.4.0 packages do not implement extensionInfo. Chromium's
  // deterministic unpacked ID still distinguishes those builds from the store.
  const info = await bridge<{ installType?: string; version?: string }>("extensionInfo").catch(() => undefined);
  const firefox = isDesktopFirefox();
  const channel = installationChannel(firefox, info?.installType);
  const installed = info?.version && VERSION_PATTERN.test(info.version) ? info.version : reportedVersion;
  const result: ExtensionUpdate = { channel, installed, status: "unknown" };
  try {
    if (channel === "chromium-store") {
      if (!checkBrowser) return { ...result, status: "managed" };
      const update = await bridge<{ status: string; version?: string }>("checkStoreUpdate");
      if (update?.status === "no_update") return { ...result, status: "current" };
      if (update?.status === "update_available") {
        return {
          ...result,
          status: "available",
          available: update.version && VERSION_PATTERN.test(update.version) ? update.version : undefined,
        };
      }
      return result;
    }
    if (channel === "firefox-store") {
      const addon = await fetchJson(MOZILLA_ADDON_API);
      const available = addon.current_version?.version;
      return typeof available === "string" && VERSION_PATTERN.test(available)
        ? { ...result, available, status: isBridgeVersionAtLeast(installed, available) ? "current" : "available" }
        : result;
    }
    const release = latestManualRelease(await fetchJson(GITHUB_RELEASE_API), firefox);
    return release
      ? { ...result, available: release.version, href: release.href, status: isBridgeVersionAtLeast(installed, release.version) ? "current" : "available" }
      : result;
  } catch {
    return result;
  }
}
