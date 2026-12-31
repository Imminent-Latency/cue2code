import type { ChromeApi } from "./chrome-types";
import type { ProjectHost, WebFolders } from "./project-copies";

const STORAGE_KEY = "pt_ext_web_folders_v1";
const STORAGE_KEY_KEPT = "pt_ext_kept_folders_v1";
const LOOPBACK_RE = /^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)$/;

/** A site's folder inside a project, by site. Another project folder makes it meaningless. */
type Saved = { project: string; web: string; chosen: boolean };

/** The user keeps this project although the site's server runs from the other one. */
type Kept = { project: string; elsewhere: string };

export type WebFolderInfo = WebFolders & {
  /** Relative to the project folder, and empty when it is the project folder. */
  web: string;
  /** The user picked it, so nothing changes it by itself. */
  chosen: boolean;
  /** The user was asked about `elsewhere` and keeps this project. */
  kept?: boolean;
};

/** A site's page, and the project folder it uses. */
export type WebFolderSite = { origin: string; project: string; incognito?: boolean };

function httpUrl(origin: string): URL | null {
  const url = URL.parse(origin);
  return url?.protocol === "http:" || url?.protocol === "https:" ? url : null;
}

/** The port of a site on this computer. Any other site's port says nothing about it. */
export function localPort(origin: string): number | undefined {
  const url = httpUrl(origin);
  if (!url || !LOOPBACK_RE.test(url.hostname)) return undefined;
  return Number(url.port) || (url.protocol === "https:" ? 443 : 80);
}

/**
 * Whether a local proxy may answer for the site. Tools give apps names such as
 * `shop.localhost` that way, and the port then belongs to the proxy.
 */
export function mayBeProxied(origin: string): boolean {
  return Boolean(httpUrl(origin)?.hostname.endsWith(".localhost"));
}

/** Pass only an unambiguous absolute directory to native project discovery. */
export function localFileFolder(site: string, platform: unknown): string | undefined {
  const url = URL.parse(site);
  if (
    url?.protocol !== "file:" ||
    !platform || typeof platform !== "object" || !("os" in platform) ||
    typeof platform.os !== "string" ||
    /%(?:2f|00)/i.test(url.pathname) || url.pathname.startsWith("//")
  ) return undefined;

  let directory: string;
  try {
    directory = decodeURIComponent(url.pathname);
  } catch {
    return undefined;
  }
  if (platform.os !== "win") return url.host ? undefined : directory;

  const drive = /^\/[a-z]:\//i.test(url.pathname);
  const path = drive ? directory.slice(3) : directory;
  if (/[<>:"|?*\\]|[. ](?=\/|$)/.test(path)) return undefined;
  if (url.host) {
    // A UNC directory needs a named server, not a Windows device path, and a share.
    if (drive || !/^[a-z\d][a-z\d.-]*$/i.test(url.host) || !/^\/[^/]+\//.test(directory)) return undefined;
    return `//${url.host}${directory}`;
  }
  return drive ? directory.slice(1) : undefined;
}

/** A discovered Git root must contain the page directory, not merely look like its prefix. */
export function containsFileFolder(project: string, directory: string): boolean {
  const windows = /^(?:[a-z]:\/|\/\/)/i.test(directory);
  const root = windows ? project.replaceAll("\\", "/") : project;
  const boundary = root.endsWith("/") ? root : `${root}/`;
  return directory.startsWith(boundary);
}

/** Knows from which folder of its project each site runs. */
export class WebFolderStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly chromeApi: ChromeApi,
    private readonly host: ProjectHost,
  ) {}

  /** Incognito windows keep it in memory, like everything there. */
  private area({ incognito }: WebFolderSite) {
    const { local, session } = this.chromeApi.storage;
    return incognito ? session : local;
  }

  private async readAll(site: WebFolderSite): Promise<Record<string, Saved>> {
    const stored = await this.area(site)?.get([STORAGE_KEY]);
    const all = { ...(stored?.[STORAGE_KEY] as Record<string, Saved> | undefined) };
    delete all["file://"];
    return all;
  }

  private async read(site: WebFolderSite): Promise<Saved | undefined> {
    const saved = (await this.readAll(site))[site.origin];
    return saved?.project === site.project ? saved : undefined;
  }

  /** One at a time, so what was found cannot replace what the user picked meanwhile. */
  private save(
    site: WebFolderSite,
    next: Omit<Saved, "project"> | null,
    check?: () => Promise<unknown>,
  ): Promise<void> {
    const run = this.queue.then(async () => {
      await check?.();
      const all = await this.readAll(site);
      const now = all[site.origin];
      if (next && !next.chosen && now?.chosen && now.project === site.project) return;
      if (next) all[site.origin] = { project: site.project, ...next };
      else delete all[site.origin];
      await this.area(site)?.set({ [STORAGE_KEY]: all });
    });
    this.queue = run.catch(() => {});
    return run;
  }

  /** Looks where the site's server runs now, and remembers it for when it does not. */
  async find(site: WebFolderSite): Promise<WebFolderInfo> {
    const port = mayBeProxied(site.origin) ? undefined : localPort(site.origin);
    const info = await this.host("webFolders", {
      folder: site.project,
      ...(port ? { port } : {}),
    });
    // What the user is picking right now counts too.
    await this.queue;
    const kept = (await this.readKept(site))[site.origin];
    const isKept = kept?.project === site.project && kept.elsewhere === info.elsewhere;
    const found = { ...info, ...(isKept ? { kept: true } : {}) };
    const saved = await this.read(site);
    if (saved?.chosen) return { ...found, web: saved.web, chosen: true };
    const only = found.folders.length === 1 ? found.folders[0] : undefined;
    const web = found.running ?? saved?.web ?? only;
    if (web !== undefined && web !== saved?.web) await this.save(site, { web, chosen: false });
    return { ...found, web: web ?? "", chosen: false };
  }

  /** Null goes back to finding it. */
  async choose(site: WebFolderSite, web: string | null): Promise<WebFolderInfo> {
    await this.save(site, web === null ? null : { web, chosen: true }, async () => {
      if (web) await this.host("webFolders", { folder: site.project, web });
    });
    return this.find(site);
  }

  private async readKept(site: WebFolderSite): Promise<Record<string, Kept>> {
    const stored = await this.area(site)?.get([STORAGE_KEY_KEPT]);
    return { ...(stored?.[STORAGE_KEY_KEPT] as Record<string, Kept> | undefined) };
  }

  /** Remembers that this project is right although the server runs from another one. */
  async keep(site: WebFolderSite, elsewhere: string): Promise<WebFolderInfo> {
    const run = this.queue.then(async () => {
      const all = await this.readKept(site);
      all[site.origin] = { project: site.project, elsewhere };
      await this.area(site)?.set({ [STORAGE_KEY_KEPT]: all });
    });
    this.queue = run.catch(() => {});
    await run;
    return this.find(site);
  }

  /** The web folder of any site of this project, for Settings, where no site is open. */
  async known(project: string): Promise<string> {
    const all = await this.readAll({ origin: "", project });
    return Object.values(all).find((saved) => saved.project === project && saved.web)?.web ?? "";
  }

  /** The folder as last known, so it stays the same between a look at a preview and its start. */
  async current(site: WebFolderSite): Promise<string> {
    return (await this.read(site))?.web ?? (await this.find(site)).web;
  }
}
