import { useEffect, useRef } from 'react'
import { gridPasteText, type SpreadsheetModel } from './spreadsheetModel'

// The grid's clipboard, made to trade with Excel and Numbers (Work Item 85).
// IronCalc's grid copies its own JSON (formulas and styles, for pastes within
// the app) plus trimmed text, and pastes other apps' text with a stricter
// reading of quotes. These listeners sit on the grid's element in the capture
// phase, so they run before the grid's own React handlers.

/** The text the grid last put on the clipboard: a paste of exactly that is the grid's own copy. */
let ownCopy: string | null = null

/** Pastes this module dispatched itself, which its own listener lets through. */
const redispatched = new WeakSet<Event>()

/** A copy or paste in a cell being typed in, the formula bar or a dialog: the grid leaves those alone, and so does this. */
const inEditor = (event: Event) => event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]') !== null

/**
 * Copy (and cut) put the selected cells on the clipboard as tab-separated
 * text and an HTML table, beside the grid's own JSON. Paste of another app's
 * text goes to the grid parsed as `parseTsv` reads it; a paste of the grid's
 * own copy is left to the grid. `onPaste` runs once a paste has landed.
 */
export function useGridClipboard(element: HTMLElement | null, model: SpreadsheetModel, canEdit: boolean, onPaste: () => void) {
  const current = useRef({ model, canEdit, onPaste })
  current.current = { model, canEdit, onPaste }

  useEffect(() => {
    if (!element) return
    const copy = (event: ClipboardEvent) => {
      const data = event.clipboardData
      if (!data || inEditor(event) || (event.type === 'cut' && !current.current.canEdit)) return
      const { tsv, html } = current.current.model.copySelection()
      data.setData('text/plain', tsv)
      data.setData('text/html', html)
      ownCopy = tsv
      // The grid's handler runs next and writes its own text/plain over ours; keep its JSON, drop its text.
      const setData = data.setData.bind(data)
      Object.defineProperty(data, 'setData', { configurable: true, value: (type: string, value: string) => type !== 'text/plain' && setData(type, value) })
    }
    const paste = (event: ClipboardEvent) => {
      const data = event.clipboardData
      if (!data || redispatched.has(event) || inEditor(event) || !current.current.canEdit) return
      const text = data.getData('text/plain')
      if (data.types.includes('application/json') && text === ownCopy) {
        // The grid's own copy: it pastes formulas and styles. Note the edit once it has.
        setTimeout(() => current.current.onPaste())
        return
      }
      const quoted = gridPasteText(text)
      if (quoted === null) return
      event.preventDefault()
      event.stopPropagation()
      const transfer = new DataTransfer()
      transfer.setData('text/plain', quoted)
      const ours = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
      redispatched.add(ours)
      event.target?.dispatchEvent(ours)
      current.current.onPaste()
    }
    element.addEventListener('copy', copy, true)
    element.addEventListener('cut', copy, true)
    element.addEventListener('paste', paste, true)
    return () => {
      element.removeEventListener('copy', copy, true)
      element.removeEventListener('cut', copy, true)
      element.removeEventListener('paste', paste, true)
    }
  }, [element])
}
