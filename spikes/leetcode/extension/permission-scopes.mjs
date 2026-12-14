export function sitePermissionScope(site, manifest) {
  const hostname = site === 'leetcode' ? 'leetcode.com' : 'adventofcode.com';
  const permissions = ['cookies'];
  if (!manifest.permissions.includes('declarativeNetRequestWithHostAccess')) {
    permissions.push('declarativeNetRequestWithHostAccess');
  }
  return { permissions, origins: [`https://${hostname}/*`] };
}

export function permissionScope(scope, manifest) {
  if (scope === 'nativeMessaging') return { permissions: ['nativeMessaging'] };
  if (scope === 'leetcode' || scope === 'aoc') return sitePermissionScope(scope, manifest);
}
