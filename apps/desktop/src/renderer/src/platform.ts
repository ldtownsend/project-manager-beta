export const isMac = navigator.platform.toLowerCase().includes('mac')
const isWindows = navigator.platform.toLowerCase().startsWith('win')

/** What showing a file in the system's file manager is called on this platform. */
export const REVEAL_LABEL = isMac ? 'Reveal in Finder' : isWindows ? 'Reveal in File Explorer' : 'Reveal in File Manager'

/** True when ⌘ (macOS) or Ctrl (elsewhere) was held, which opens the item to the side. */
export function opensToSide(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isMac ? event.metaKey : event.ctrlKey
}
