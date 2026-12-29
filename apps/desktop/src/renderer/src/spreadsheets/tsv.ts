// The plain-text block spreadsheets trade on the clipboard: cells split by
// tabs, rows by line breaks. Excel writes CRLF rows and a final line break,
// Numbers LF rows; both put a cell holding a tab, a line break or a quote
// in double quotes, with each quote doubled.

/**
 * A clipboard block's cells, row by row. A field that starts with `"` and
 * closes at a tab, a line break or the end is quoted: its quotes are dropped,
 * `""` is one quote, and it may hold tabs and line breaks. Any other field
 * is taken as it is, quotes and all. One final line break ends the last row.
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let at = 0
  while (at < text.length) {
    const quoted = text[at] === '"' ? quotedField(text, at) : null
    let field: string
    if (quoted) {
      field = quoted.value
      at = quoted.end
    } else {
      const end = fieldEnd(text, at)
      field = text.slice(at, end)
      at = end
    }
    row.push(field)
    if (text[at] === '\t') {
      at += 1
      // A tab last of all leaves one more, empty, field.
      if (at === text.length) row.push('')
      continue
    }
    rows.push(row)
    row = []
    at += lineBreak(text, at)
  }
  return rows
}

/** The quoted field starting at `at`, if it closes where a field may end. */
function quotedField(text: string, at: number): { value: string; end: number } | null {
  let value = ''
  for (let i = at + 1; i < text.length; i += 1) {
    if (text[i] !== '"') {
      value += text[i]
    } else if (text[i + 1] === '"') {
      value += '"'
      i += 1
    } else {
      const end = i + 1
      return end === text.length || text[end] === '\t' || lineBreak(text, end) > 0 ? { value, end } : null
    }
  }
  return null
}

/** Where an unquoted field starting at `at` ends: the next tab or line break, or the end. */
function fieldEnd(text: string, at: number): number {
  let end = at
  while (end < text.length && text[end] !== '\t' && text[end] !== '\n' && text[end] !== '\r') end += 1
  return end
}

/** How long the line break at `at` is: 2 for CRLF, 1 for LF or CR, 0 for none. */
function lineBreak(text: string, at: number): number {
  if (text[at] === '\r') return text[at + 1] === '\n' ? 2 : 1
  return text[at] === '\n' ? 1 : 0
}

/**
 * A block of cells as Excel puts it on the clipboard: tabs between cells,
 * CRLF after every row. A cell holding a tab, a line break or a quote is
 * quoted, so `parseTsv` (and Excel, and Numbers) read it back whole.
 */
export function toTsv(rows: string[][]): string {
  return rows.map((row) => `${row.map(tsvField).join('\t')}\r\n`).join('')
}

function tsvField(text: string): string {
  return /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * The same block as an HTML table, which Excel and Numbers also paste as
 * cells. A line break stays inside its cell (`mso-data-placement` is how
 * Excel itself writes one).
 */
export function toHtmlTable(rows: string[][]): string {
  const cell = (text: string) => `<td>${escapeHtml(text).replace(/\r\n|\r|\n/g, '<br style="mso-data-placement:same-cell;">')}</td>`
  return `<meta charset="utf-8"><table>${rows.map((row) => `<tr>${row.map(cell).join('')}</tr>`).join('')}</table>`
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
