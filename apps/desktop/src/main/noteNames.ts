// File names the app makes from a title. A Workspace may sync through OneDrive
// to a Windows machine (#24), so names must be ones Windows and OneDrive
// accept. Names the user or Claude choose themselves never pass through here.

/** Characters Windows refuses in a file name, plus `#` and `%`, which OneDrive refuses, and control characters. */
const REFUSED = /["*:<>?/\\|#%\u0000-\u001f]/g

/** Device names Windows reserves, alone or before an extension (`nul.backup`). */
const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?=\.|$)/i

/** What a note, canvas or Spreadsheet is called until it's given a name: New note, New canvas and New spreadsheet make one at once, named later in the Explorer. */
export const UNTITLED_NOTE = 'Untitled note'
export const UNTITLED_CANVAS = 'Untitled canvas'
export const UNTITLED_SPREADSHEET = 'Untitled spreadsheet'

/** Turns a title into a file stem Windows and OneDrive accept; empty when nothing usable is left. */
export function stemFromTitle(title: string): string {
  const stem = title
    .replace(REFUSED, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
  return stem.replace(RESERVED, '$1_')
}
