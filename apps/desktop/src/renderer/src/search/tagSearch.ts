import { useEffect, useEffectEvent } from 'react'

/** The Search query for every Note with a tag, nested tags included: `tag:Book`. */
export const tagQuery = (tag: string) => `tag:${tag}`

const listeners = new Set<(tag: string) => void>()

/**
 * Shows every Note with `tag` (Work Item 212): the window's Search view, on
 * `tag:<tag>`. Anything that shows tags (a pill in the editor, Feature 213's
 * Tags view) opens a tag through this.
 */
export function showNotesWithTag(tag: string) {
  for (const listener of listeners) listener(tag)
}

/** Listens for `showNotesWithTag`; the window that shows the Search view does. */
export function useShowNotesWithTag(show: (tag: string) => void) {
  const onShow = useEffectEvent(show)
  useEffect(() => {
    const listener = (tag: string) => onShow(tag)
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }, [])
}
