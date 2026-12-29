import type { CsvFormat } from './spreadsheetModel'

/**
 * The `n`th try at a new file's name beside a Spreadsheet: its stem and
 * `suffix`, numbered from 2, with `extension` or its own. Save a copy makes
 * `Budget copy.xlsx`, `Budget copy 2.xlsx` (Work Item 81); Save as .csv
 * makes `Budget.csv`, `Budget 2.csv` (Work Item 107).
 */
export function besidePath(path: string, n: number, { suffix = '', extension }: { suffix?: string; extension?: string }): string {
  const [, stem, own] = /^(.*?)(\.[^./]*)?$/.exec(path)!
  return `${stem}${suffix}${n === 1 ? '' : ` ${n}`}${extension ?? own ?? ''}`
}

/** How the app writes a .csv it makes: UTF-8 without a BOM, commas, and the platform's line ending after every row. */
export const NEW_CSV: CsvFormat = {
  bom: false,
  delimiter: ',',
  newline: navigator.platform.toLowerCase().startsWith('win') ? '\r\n' : '\n',
  finalNewline: true,
}
