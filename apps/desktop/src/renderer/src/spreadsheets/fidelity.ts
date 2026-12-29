// The fidelity guard (Work Item 81). The engine keeps an .xlsx's values,
// formulas, number formats, merged cells, column widths, frozen panes and basic
// font and fill styles, and writes a fresh file without anything else. So an
// .xlsx with any other part opens read-only, and is never written over.

/** A kind of part the engine drops on save, as the guard's bar names it. */
export type UnkeptPart =
  | 'charts'
  | 'pivot tables'
  | 'drawings and images'
  | 'comments'
  | 'macros'
  | 'conditional formatting'
  | 'data validation'
  | 'parts the app could not check'

/** Each kind, by the zip entries that hold it. Also the order the bar names them in. */
const BY_ENTRY: [UnkeptPart, (name: string) => boolean][] = [
  ['charts', (name) => name.startsWith('xl/charts/')],
  ['pivot tables', (name) => name.startsWith('xl/pivotTables/')],
  // Images, shapes, and the legacy drawings comments and form controls are kept in.
  ['drawings and images', (name) => name.startsWith('xl/drawings/')],
  ['comments', (name) => name.startsWith('xl/comments') || name.startsWith('xl/threadedComments/')],
  ['macros', (name) => name.endsWith('vbaProject.bin')],
]

/** Each kind kept in a sheet's own XML, by its element (`x14:` ones included, in the sheet's extensions). */
const BY_SHEET_ELEMENT: [UnkeptPart, RegExp][] = [
  ['conditional formatting', /<(\w+:)?conditionalFormatting\b/],
  ['data validation', /<(\w+:)?dataValidations?\b/],
]

const ORDER: UnkeptPart[] = [...BY_ENTRY.map(([part]) => part), ...BY_SHEET_ELEMENT.map(([part]) => part), 'parts the app could not check']

/**
 * The kinds of part in an .xlsx that a save would lose, in a fixed order, each
 * once: none for a file the app can keep. A file whose zip can't be listed
 * counts as having parts the app could not check, so it is never written over.
 */
export async function partsTheAppCantKeep(bytes: Uint8Array): Promise<UnkeptPart[]> {
  const found = new Set<UnkeptPart>()
  try {
    const entries = zipEntries(bytes)
    for (const entry of entries) for (const [part, holds] of BY_ENTRY) if (holds(entry.name)) found.add(part)
    for (const entry of entries.filter((e) => /^xl\/worksheets\/[^/]+\.xml$/.test(e.name))) {
      const xml = await entry.text()
      for (const [part, element] of BY_SHEET_ELEMENT) if (element.test(xml)) found.add(part)
    }
  } catch {
    found.add('parts the app could not check')
  }
  return ORDER.filter((part) => found.has(part))
}

interface ZipEntry {
  name: string
  text(): Promise<string>
}

const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50

/**
 * The entries of a zip, from its central directory (an .xlsx is one). Enough
 * for an .xlsx: stored or deflated entries, no zip64 (Excel writes zip64 only
 * past 4 GB). Throws on anything else.
 */
function zipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // The end record is the last 22 bytes, unless the zip has a comment (at most 64 KB) after it.
  let end = bytes.length - 22
  while (end >= 0 && end >= bytes.length - 22 - 0xffff && view.getUint32(end, true) !== END_OF_CENTRAL_DIRECTORY) end--
  if (end < 0 || view.getUint32(end, true) !== END_OF_CENTRAL_DIRECTORY) throw new Error('Not a zip')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const names = new TextDecoder()
  const entries: ZipEntry[] = []
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== CENTRAL_DIRECTORY_ENTRY) throw new Error('Broken zip directory')
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    entries.push({ name, text: () => entryText(bytes, view, local, method, size) })
  }
  return entries
}

async function entryText(bytes: Uint8Array, view: DataView, local: number, method: number, size: number): Promise<string> {
  if (view.getUint32(local, true) !== LOCAL_HEADER) throw new Error('Broken zip entry')
  const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
  const data = bytes.slice(start, start + size)
  if (method === 0) return new TextDecoder().decode(data)
  if (method !== 8) throw new Error(`Unknown zip compression ${method}`)
  const inflated = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Response(inflated).text()
}
