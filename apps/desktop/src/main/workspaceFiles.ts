import { extname } from 'node:path'
import { AGENT_WORKSPACE_MOUNT, pathInside } from './fileSystem'

/**
 * The scheme the renderer loads Workspace files from as URLs, for what the
 * page itself can't read over IPC: a PDF shown by Chromium's own viewer in an
 * iframe (Work Item 90). The main process registers it as a privileged
 * scheme and serves it with `protocol.handle`.
 *
 * A URL is `pm-file://<token>/<path>`: the token names an open Workspace,
 * never its folder, so a page can only reach the Workspace it was given a
 * token for, and the path can't leave that folder.
 */
export const WORKSPACE_FILE_SCHEME = 'pm-file'

/** The URL the renderer loads a Workspace file from. */
export function workspaceFileUrl(token: string, path: string): string {
  const segments = path.split('/').map((segment) => encodeURIComponent(segment))
  return `${WORKSPACE_FILE_SCHEME}://${token}/${segments.join('/')}`
}

/**
 * The absolute path a `pm-file:` URL serves, or null when the URL isn't one,
 * names no open Workspace, or points outside it. `rootOf` maps a token to
 * its Workspace folder.
 */
export function resolveWorkspaceFileUrl(url: string, rootOf: (token: string) => string | undefined): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${WORKSPACE_FILE_SCHEME}:`) return null
  const root = rootOf(parsed.hostname)
  if (!root) return null
  let path: string
  try {
    path = decodeURIComponent(parsed.pathname).replace(/^\/+/, '')
  } catch {
    return null
  }
  // The Agent Workspace's files are reached by a name with a NUL in it; nothing else in a path may be one.
  const named = path.startsWith(`${AGENT_WORKSPACE_MOUNT}/`) ? path.slice(AGENT_WORKSPACE_MOUNT.length) : path
  if (path === '' || named.includes('\0')) return null
  try {
    return pathInside(root, path)
  } catch {
    return null
  }
}

const CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
}

/** The Content-Type a served file is given; what the viewer in the iframe keys on. */
export function contentTypeOf(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
}
