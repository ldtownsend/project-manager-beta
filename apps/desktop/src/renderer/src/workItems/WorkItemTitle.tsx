import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { titleFromHeading } from '../../../shared/workItems'

/**
 * Where an editable title puts its commit, for its editor to take what's typed
 * in it without moving focus off it (ADO #582): on leaving the tab, ahead of
 * its blur.
 */
export const TitleCommitContext = createContext<RefObject<(() => void) | null> | null>(null)

/**
 * A Work Item's title as an H1 above its Description (Work Item 26). The app
 * draws it from the frontmatter `title`; it's never written into the body,
 * where a `#` heading would be read as part of the Description. It edits in
 * place: Enter or leaving it saves, Escape cancels, and a blank keeps the old
 * title.
 */
export function WorkItemTitle({ title, onChange }: { title: string; onChange: (title: string) => void }) {
  const ref = useRef<HTMLHeadingElement | null>(null)
  // Kept past unmounting: a closing tab's editor commits after React has let go of the element.
  const [keep] = useState(() => (node: HTMLHeadingElement | null) => {
    if (node) ref.current = node
  })
  // The text is the element's own: React never renders it, so typing isn't fought over. The
  // file's title lands whenever it isn't being edited, so a change on disk shows at once.
  useLayoutEffect(() => {
    const h1 = ref.current
    if (h1 && document.activeElement !== h1 && h1.textContent !== title) h1.textContent = title
  }, [title])

  function commit() {
    const h1 = ref.current
    if (!h1) return
    const next = titleFromHeading(h1.textContent ?? '', title)
    // Only when it differs, which would otherwise move the caret of a title committed while it has focus.
    if (h1.textContent !== next) h1.textContent = next
    if (next !== title) onChange(next)
  }

  const editorCommit = useContext(TitleCommitContext)
  useEffect(() => {
    if (editorCommit) editorCommit.current = commit
  })

  function onKeyDown(event: KeyboardEvent<HTMLHeadingElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.currentTarget.textContent = title
      event.currentTarget.blur()
    }
  }

  return (
    <h1
      ref={keep}
      className="text-[1.75rem] leading-[1.2] font-semibold break-words whitespace-pre-wrap outline-none"
      contentEditable="plaintext-only"
      spellCheck={false}
      onKeyDown={onKeyDown}
      onBlur={commit}
    />
  )
}
