"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, RotateCcw } from "lucide-react";
import { Button } from "./ui";
import { EXTENSION_RELEASES_URL } from "@/lib/extension-setup";
import { checkExtensionUpdate, CHROMIUM_UPDATE_HELP, FIREFOX_UPDATE_HELP, type ExtensionUpdate } from "@/lib/extension-updates";

function updateGuidance(channel: ExtensionUpdate["channel"]) {
  switch (channel) {
    case "chromium-store":
      return "Your browser updates store installs automatically. To apply an update now, open your browser’s extensions page, turn on Developer mode, and choose Update.";
    case "firefox-store":
      return "Firefox updates store installs automatically. To check now, open about:addons, then choose Check for Updates from the gear menu.";
    case "firefox-manual":
      return "Download the Firefox ZIP. In about:debugging, open This Firefox, remove the old temporary add-on, and load the new ZIP. Temporary add-ons are removed when Firefox closes.";
    case "chromium-manual":
      return "Replace the files in your existing extension folder with the extracted download, or pull the latest changes if you installed from a checkout. Open your browser’s extensions page and choose Reload on Cue2Code Bridge.";
  }
}

function updateTitle(checking: boolean, result: ExtensionUpdate | undefined) {
  if (checking) return "Checking for updates…";
  switch (result?.status) {
    case "available":
      return result.available ? `Version ${result.available} is available` : "An extension update is available";
    case "current":
      return "Your extension is up to date";
    case "managed":
      return "Your browser manages extension updates";
    default:
      return "Couldn’t confirm the latest version";
  }
}

export default function ExtensionUpdateStatus({ version }: { version: string }) {
  const [result, setResult] = useState<ExtensionUpdate>();
  const [checking, setChecking] = useState(true);
  const request = useRef(0);

  const refresh = useCallback(async (checkBrowser: boolean) => {
    const id = ++request.current;
    setChecking(true);
    const update = await checkExtensionUpdate(version, checkBrowser);
    if (id !== request.current) return;
    setResult(update);
    setChecking(false);
  }, [version]);

  useEffect(() => {
    void refresh(false);
    return () => { request.current++; };
  }, [refresh]);

  const downloadUrl = result?.status === "available" ? result.href : undefined;
  const manual = result?.channel.endsWith("-manual");
  const helpUrl = result?.channel === "firefox-store" ? FIREFOX_UPDATE_HELP : CHROMIUM_UPDATE_HELP;
  const link = manual ? downloadUrl ?? EXTENSION_RELEASES_URL : helpUrl;
  const linkText = downloadUrl ? "Download update" : manual ? "Extension releases" : "Browser update help";

  return (
    <div className="extension-update">
      <div role="status">
        <strong className={result?.status === "available" ? "extension-update-available" : undefined}>{updateTitle(checking, result)}</strong>
        <p>{result ? `Installed version ${result.installed}. ${updateGuidance(result.channel)}` : `Installed version ${version}.`}</p>
      </div>
      <div className="extension-update-actions">
        <Button className="button secondary compact" onClick={() => void refresh(true)} disabled={checking}>
          Check for updates <RotateCcw size={14} />
        </Button>
        {result && (
          <a href={link} target="_blank" rel="noopener noreferrer">
            {linkText} <ArrowUpRight size={14} />
          </a>
        )}
      </div>
    </div>
  );
}
