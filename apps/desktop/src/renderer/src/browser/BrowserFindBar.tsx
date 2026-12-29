import type { WebviewTag } from 'electron'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export interface BrowserFindBarProps {
  /** The page to find in. */
  view: WebviewTag
  /** Changes on each ⌘F: the text box takes the focus again, its text selected. */
  focusKey: number
  /** Esc or the close button: the bar goes and the page gets the keyboard back. */
  onClose: () => void
}

/**
 * Find in a Browser Tab's page (Work Item 33), above it: the page's own
 * `findInPage`, which highlights every match and scrolls to the current one.
 * Typing finds as it goes, Enter goes to the next match and ⇧Enter to the one
 * before, round again at the ends; the bar shows which match of how many.
 */
export function BrowserFindBar({ view, focusKey, onClose }: BrowserFindBarProps) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [result, setResult] = useState<{ active: number; matches: number } | null>(null)
  // Only the latest request's answer counts: an earlier one may arrive after it.
  const latest = useRef(0)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focusKey])

  useEffect(() => {
    const onFound = ({ result: found }: Electron.FoundInPageEvent) => {
      if (found.requestId === latest.current) setResult({ active: found.activeMatchOrdinal, matches: found.matches })
    }
    view.addEventListener('found-in-page', onFound)
    return () => {
      view.removeEventListener('found-in-page', onFound)
    }
  }, [view])

  // The highlights go with the bar.
  useEffect(() => () => view.stopFindInPage('keepSelection'), [view])

  function search(value: string) {
    setText(value)
    if (value === '') {
      latest.current = 0
      setResult(null)
      view.stopFindInPage('clearSelection')
    } else {
      latest.current = view.findInPage(value, { findNext: true })
    }
  }

  function step(forward: boolean) {
    if (text !== '') latest.current = view.findInPage(text, { forward, findNext: false })
  }

  return (
    <form
      role="search"
      aria-label="Find in page"
      className="flex items-center gap-1 border-b px-2 py-1 text-sm"
      onSubmit={(event) => {
        event.preventDefault()
        step(true)
      }}
    >
      <input
        ref={input}
        type="text"
        aria-label="Find"
        placeholder="Find in page"
        autoComplete="off"
        spellCheck={false}
        className="bg-background h-7 w-56 min-w-0 shrink rounded border px-2"
        value={text}
        onChange={(event) => search(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          } else if (event.key === 'Enter' && event.shiftKey) {
            event.preventDefault()
            step(false)
          }
        }}
      />
      <button type="button" aria-label="Previous" title="Previous (⇧Enter)" className="hover:bg-accent flex size-7 shrink-0 items-center justify-center rounded" onClick={() => step(false)}>
        <ChevronUp size={16} />
      </button>
      <button type="submit" aria-label="Next" title="Next (Enter)" className="hover:bg-accent flex size-7 shrink-0 items-center justify-center rounded">
        <ChevronDown size={16} />
      </button>
      {result && <span className="text-muted-foreground shrink-0 whitespace-nowrap">{result.matches === 0 ? 'No results' : `${result.active} of ${result.matches}`}</span>}
      <button type="button" aria-label="Close" title="Close (Esc)" className="hover:bg-accent ml-auto flex size-7 shrink-0 items-center justify-center rounded" onClick={onClose}>
        <X size={16} />
      </button>
    </form>
  )
}
