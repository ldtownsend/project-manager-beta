import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { pathInside } from './fileSystem'

// Images pasted or dropped into a note live beside it, in `<stem>.assets/`,
// named by content so the same image is stored once (#11, as Hubble does).

/** The folder a note's images live in: `research/fonts.md` → `research/fonts.assets`. Rename and move (#34, #36) carry it along. */
export function assetsFolderOf(notePath: string): string {
  const { dir, name } = posix.parse(notePath)
  return posix.join(dir, `${name}.assets`)
}

const EXTENSION_BY_TYPE: [RegExp, string][] = [
  [/png/, 'png'],
  [/jpe?g/, 'jpg'],
  [/webp/, 'webp'],
  [/gif/, 'gif'],
  [/bmp/, 'bmp'],
  [/svg/, 'svg'],
  [/avif/, 'avif'],
]

/** The image's extension, from its type, else from its first bytes; PNG when neither says (clipboard images usually are). */
function extensionOf(bytes: Uint8Array, mimeType: string): string {
  const type = mimeType.trim().toLowerCase()
  const byType = EXTENSION_BY_TYPE.find(([pattern]) => pattern.test(type))?.[1]
  if (byType) return byType
  const head = Buffer.from(bytes.subarray(0, 12))
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg'
  if (head.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif'
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  if (head[0] === 0x42 && head[1] === 0x4d) return 'bmp'
  return 'png'
}

const TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
}

/** A Markdown link destination: each path segment percent-encoded, so spaces don't end the link. */
const toLink = (path: string) => path.split('/').map(encodeURIComponent).join('/')

const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0

/**
 * Saves an image for a note as `<note-dir>/<stem>.assets/<first 12 hex of sha256>.<ext>`.
 * Saving the same image again reuses the file. If a different file already
 * has that short name, the full hash is used instead, so nothing is overwritten.
 * Returns the Workspace-relative path and the link to put in the note.
 */
export async function saveImage(root: string, notePath: string, bytes: Uint8Array, mimeType: string) {
  pathInside(root, notePath)
  if (bytes.length === 0) throw new Error('The image is empty')
  const folder = assetsFolderOf(notePath)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const ext = extensionOf(bytes, mimeType)
  await mkdir(pathInside(root, folder), { recursive: true })

  for (const name of [hash.slice(0, 12), hash]) {
    const path = posix.join(folder, `${name}.${ext}`)
    const full = pathInside(root, path)
    const existing = await readFile(full).catch(() => null)
    if (existing && !sameBytes(existing, bytes)) continue
    if (!existing) await writeFile(full, bytes, { flag: 'wx' })
    return { path, link: toLink(posix.relative(posix.dirname(notePath), path)) }
  }
  throw new Error(`Another file already uses this image's name in ${folder}`)
}

function decode(link: string): string {
  try {
    return decodeURIComponent(link)
  } catch {
    return link
  }
}

/** An image linked from a note (relative to it, as Markdown links are), as a data URL the editor can show. */
export async function loadImage(root: string, notePath: string, link: string): Promise<string> {
  const path = posix.normalize(posix.join(posix.dirname(notePath), decode(link)))
  const bytes = await readFile(pathInside(root, path))
  const type = TYPE_BY_EXTENSION[posix.extname(path).slice(1).toLowerCase()] ?? 'application/octet-stream'
  return `data:${type};base64,${bytes.toString('base64')}`
}

/** A Markdown link or image destination: `](dest)` or `](dest "title")`, without angle brackets. */
const MARKDOWN_DESTINATION = /(\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g

/**
 * A note's text after the note moved from `from` to `to` with its `.assets`
 * folder: each relative link into the folder points at it again. Other links,
 * and web links, are left as they are. Rename and move (#34) use it.
 */
export function rewriteAssetLinks(text: string, from: string, to: string): string {
  const oldAssets = assetsFolderOf(from)
  const newAssets = assetsFolderOf(to)
  if (posix.relative(posix.dirname(from), oldAssets) === posix.relative(posix.dirname(to), newAssets)) return text
  return text.replace(MARKDOWN_DESTINATION, (whole, open: string, link: string, close: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('/')) return whole
    const path = posix.normalize(posix.join(posix.dirname(from), decode(link)))
    if (!path.startsWith(`${oldAssets}/`)) return whole
    const moved = `${newAssets}${path.slice(oldAssets.length)}`
    return `${open}${toLink(posix.relative(posix.dirname(to), moved))}${close}`
  })
}
