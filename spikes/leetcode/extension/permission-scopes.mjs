const HOSTNAMES = {
  leetcode: 'leetcode.com',
  aoc: 'adventofcode.com',
  systemscheck: 'systemscheck.dev',
};

export function sitePermissionScope(site, manifest) {
  const hostname = HOSTNAMES[site];
  if (!hostname) return undefined;
  const permissions = ['cookies'];
  if (!manifest.permissions.includes('declarativeNetRequestWithHostAccess')) {
    permissions.push('declarativeNetRequestWithHostAccess');
  }
  return { permissions, origins: [`https://${hostname}/*`] };
}

export function permissionScope(scope, manifest) {
  if (scope === 'nativeMessaging') return { permissions: ['nativeMessaging'] };
  if (scope === 'ollama') {
    const permissions = manifest.permissions.includes('declarativeNetRequestWithHostAccess')
      ? undefined
      : ['declarativeNetRequestWithHostAccess'];
    return {
      ...(permissions ? { permissions } : {}),
      origins: ['http://127.0.0.1/*', 'http://localhost/*'],
    };
  }
  if (scope in HOSTNAMES) return sitePermissionScope(scope, manifest);
}
