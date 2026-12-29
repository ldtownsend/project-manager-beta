import type { ReadAloudController, ReadAloudState } from './controller'

/** Whether a read is under way: waiting for audio, playing, or held. Read aloud's playback keys are on only then (Work Item 151). */
export const readInProgress = (state: ReadAloudState): boolean => state.status !== 'idle'

/** What an Escape press looks like to Read aloud, before anything in the Tab has seen it. */
export interface EscapePress {
  state: ReadAloudState
  /** The press was in the Tab being read. */
  inPlayingTab: boolean
  /** The press was in a field of its own (a title being edited, a find box), where Escape means "leave this". */
  inField: boolean
  /** Something Escape would close is showing somewhere in the window: a dialog, palette, menu, list, find bar or link popover. */
  popupOpen: boolean
}

/**
 * Whether Escape stops the read (Work Item 151): only with a read under way,
 * the keyboard in the Tab being read, and nothing else for Escape to close.
 * Anywhere else it keeps its usual meaning.
 *
 * It is decided from what is on screen, before the Tab sees the key, and not
 * from whether the key was marked as handled: the editor marks every Escape
 * it is given, and a link's popover marks every Escape pressed with the caret
 * in a link, whether or not anything came of it.
 */
export function escapeStopsRead({ state, inPlayingTab, inField, popupOpen }: EscapePress): boolean {
  return readInProgress(state) && inPlayingTab && !inField && !popupOpen
}

const MEDIA_ACTIONS = ['play', 'pause', 'nexttrack', 'previoustrack', 'stop'] as const
type MediaAction = (typeof MEDIA_ACTIONS)[number]

/**
 * The part of the browser's Media Session that Read aloud uses, written out
 * so this module needs nothing of the page; `navigator.mediaSession` in the app.
 */
export interface MediaSessionLike<Metadata> {
  metadata: Metadata | null
  playbackState: 'none' | 'paused' | 'playing'
  setActionHandler(action: MediaAction, handler: (() => void) | null): void
}

/**
 * Keeps the OS media controls in step with the read (Work Item 151): the
 * keyboard's ⏮ ⏯ ⏭ keys, headphone buttons and macOS Now Playing. While a
 * read is under way they play, pause and skip it, and show the file's name;
 * when it ends the handlers are taken away, so the keys go back to whatever
 * else is playing. Returns a way to stop keeping step.
 */
export function followMediaSession<Metadata>(
  controller: Pick<ReadAloudController, 'getState' | 'subscribe' | 'pause' | 'resume' | 'next' | 'previous' | 'stop'>,
  session: MediaSessionLike<Metadata>,
  makeMetadata: (title: string) => Metadata | null,
): () => void {
  let handling = false
  let shownTitle: string | null = null
  const handlers: Record<MediaAction, () => void> = {
    play: () => controller.resume(),
    pause: () => controller.pause(),
    nexttrack: () => controller.next(),
    previoustrack: () => controller.previous(),
    stop: () => controller.stop(),
  }
  function sync() {
    const state = controller.getState()
    if (state.status === 'idle') {
      if (!handling) return
      handling = false
      shownTitle = null
      for (const action of MEDIA_ACTIONS) session.setActionHandler(action, null)
      session.metadata = null
      session.playbackState = 'none'
      return
    }
    if (!handling) {
      handling = true
      for (const action of MEDIA_ACTIONS) session.setActionHandler(action, handlers[action])
    }
    if (state.title !== shownTitle) {
      shownTitle = state.title
      session.metadata = makeMetadata(state.title)
    }
    session.playbackState = state.status === 'paused' ? 'paused' : 'playing'
  }
  sync()
  const stop = controller.subscribe(sync)
  return () => {
    stop()
    if (!handling) return
    handling = false
    for (const action of MEDIA_ACTIONS) session.setActionHandler(action, null)
    session.metadata = null
    session.playbackState = 'none'
  }
}
