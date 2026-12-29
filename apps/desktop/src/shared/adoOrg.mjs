// Which URLs are Azure DevOps organizations. Plain JavaScript, so the Work
// Item helper (src/plugin/adoWorkItem.mjs) runs it with no build.

/**
 * `org` as a URL without a trailing slash, when it is an Azure DevOps Services
 * organization; null otherwise. It comes from a file in the Workspace or a
 * flag, and `az rest` sends the login's token wherever it is told to, so
 * nothing else passes.
 */
export function adoOrgUrl(org) {
  const url = URL.canParse(org) ? new URL(org) : null
  const path = url?.pathname.replace(/\/+$/, '') ?? ''
  const hosted = url?.hostname === 'dev.azure.com' ? /^\/[^/]+$/.test(path) : (url?.hostname.endsWith('.visualstudio.com') && path === '')
  if (!url || !hosted || url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) return null
  return `${url.origin}${path}`
}

/** Why `org` can't be used as an organization URL, or null when it can. */
export const adoOrgProblem = (org) =>
  adoOrgUrl(org) ? null : `“${org}” isn’t an Azure DevOps organization URL, such as https://dev.azure.com/your-organization.`
