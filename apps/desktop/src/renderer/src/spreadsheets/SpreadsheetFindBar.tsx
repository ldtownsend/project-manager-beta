import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export interface SpreadsheetFindBarProps {
  /** Changes on each ⌘F: the text box takes the focus again, its text selected. */
  focusKey: number
  /** Selects the next cell showing the text, or the one before; false if none does. */
  onFind: (text: string, backwards: boolean) => boolean
  /** Esc or the close button: back to the grid. */
  onClose: () => void
}

/**
 * Find in a Spreadsheet (Work Item 84), over its grid: Enter selects the next
 * cell on the active sheet showing the text, ⇧Enter the one before, round
 * again at the end; Esc goes back to the grid.
 */
export function SpreadsheetFindBar({ focusKey, onFind, onClose }: SpreadsheetFindBarProps) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focusKey])
  const find = (backwards: boolean) => setMissing(text !== '' && !onFind(text, backwards))
  return (
    <form
      role="search"
      aria-label="Find in sheet"
      className="flex items-center gap-1 border-b px-2 py-1 text-sm"
      onSubmit={(event) => {
        event.preventDefault()
        find(false)
      }}
    >
      <input
        ref={input}
        type="text"
        aria-label="Find"
        placeholder="Find in sheet"
        className="bg-background h-7 w-56 rounded border px-2"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setMissing(false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          } else if (event.key === 'Enter' && event.shiftKey) {
            event.preventDefault()
            find(true)
          }
        }}
      />
      <button type="button" aria-label="Previous" title="Previous (⇧Enter)" className="hover:bg-accent flex size-7 items-center justify-center rounded" onClick={() => find(true)}>
        <ChevronUp size={16} />
      </button>
      <button type="submit" aria-label="Next" title="Next (Enter)" className="hover:bg-accent flex size-7 items-center justify-center rounded">
        <ChevronDown size={16} />
      </button>
      {missing && <span className="text-muted-foreground">No results</span>}
      <button type="button" aria-label="Close" title="Close (Esc)" className="hover:bg-accent ml-auto flex size-7 items-center justify-center rounded" onClick={onClose}>
        <X size={16} />
      </button>
    </form>
  )
}
