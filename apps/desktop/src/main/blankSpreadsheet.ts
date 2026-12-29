import { resolve } from 'node:path'

/**
 * A new Spreadsheet: a blank workbook with one empty sheet, as the engine
 * writes one (`new Model('Workbook', 'en', 'UTC', 'en').toXlsx()` from
 * @ironcalc/wasm-xlsx). Checked in, since the engine runs only in the
 * renderer. It sits in the app's own folder (apps/desktop/resources), found
 * from out/main when built and from src/main in tests alike, so this module
 * must stay directly in src/main. tests/unit/blankSpreadsheet.test.ts checks
 * the app opens it, and can keep it.
 */
export const BLANK_SPREADSHEET = resolve(__dirname, '../../resources/blank.xlsx')
