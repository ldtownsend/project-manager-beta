import { useEffect, useSyncExternalStore } from 'react'
import { isReadAloudSetUp } from '../../../shared/readAloud'
import { createReadAloudController, type AudioPlayer, type ReadAloudState, type SpokenSegment } from './controller'
import { speechEnd } from './speechEnd'

/** Decodes audio without sound or a device: only to look at its samples. One serves every clip. */
let decoder: OfflineAudioContext | undefined

/** Where a clip's speech ends, or null to play it to its end, as when it can't be decoded (Work Item 190). */
async function speechEndOf(audio: Uint8Array): Promise<number | null> {
  try {
    decoder ??= new OfflineAudioContext(1, 1, 24_000)
    // decodeAudioData takes the buffer for itself, so it gets a copy.
    const decoded = await decoder.decodeAudioData(audio.slice().buffer)
    return speechEnd(decoded.getChannelData(0), decoded.sampleRate)
  } catch {
    return null
  }
}

/** How often a playing clip is checked for having reached the end of its speech. */
const WATCH_MS = 20

/**
 * A sentence's audio in an HTML audio element: its speed changes without its pitch, which is the
 * element's default. It ends where its speech does, not after the silence Azure pads a short
 * sentence with (Work Item 190): the clip is decoded alongside playing, and once it has played
 * past its last sound it stops and counts as ended.
 */
function htmlAudioPlayer(audio: Uint8Array, mimeType: string): AudioPlayer {
  const url = URL.createObjectURL(new Blob([audio as BlobPart], { type: mimeType }))
  const element = new Audio(url)
  element.preservesPitch = true
  let live = true
  let ended = false
  let stopAt: number | null = null
  let watch: ReturnType<typeof setInterval> | undefined
  const endedListeners: (() => void)[] = []
  const unwatch = () => {
    clearInterval(watch)
    watch = undefined
  }
  const finish = () => {
    if (!live || ended) return
    ended = true
    unwatch()
    element.pause()
    for (const listener of endedListeners) listener()
  }
  void speechEndOf(audio).then((end) => {
    stopAt = end
  })
  element.addEventListener('ended', finish)
  return {
    // Pausing before the audio has begun makes the browser reject `play()` with an AbortError.
    // That is a pause, not a failure: without this, Pause pressed just after a skip ended the read (Work Item 150).
    play: () => {
      unwatch()
      watch = setInterval(() => {
        if (stopAt !== null && element.currentTime >= stopAt) finish()
      }, WATCH_MS)
      return element.play().catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
      })
    },
    pause: () => {
      unwatch()
      element.pause()
    },
    getTime: () => element.currentTime,
    setSpeed: (rate) => {
      // Set both: a new source would otherwise go back to the default rate.
      element.defaultPlaybackRate = rate
      element.playbackRate = rate
    },
    onEnded: (listener) => void endedListeners.push(listener),
    onError: (listener) => element.addEventListener('error', () => live && listener()),
    dispose() {
      live = false
      unwatch()
      element.pause()
      element.removeAttribute('src')
      URL.revokeObjectURL(url)
    },
  }
}

/**
 * The window's Read aloud (Work Item 148): the one controller every surface
 * drives and watches. Work Items 149, 150 and 151 add their surfaces to it.
 */
export const readAloud = createReadAloudController({
  speak: (text) => window.desktop.readAloud.speak(text),
  createPlayer: htmlAudioPlayer,
})

/** The read under way and anything Read aloud has to say, kept current. */
export function useReadAloudState(): ReadAloudState {
  return useSyncExternalStore(readAloud.subscribe, readAloud.getState)
}

/** What a read says, how the Tab shows the segment being read (null: none), and where it starts. */
export interface ReadSource {
  segments: SpokenSegment[]
  show: (index: number | null) => void
  /** The segment to start with; the first by default. */
  startAt?: number
}

/** What a Tab gives Read aloud: its name, and on each read what it says and how it marks the place. */
export interface Readable {
  title: () => string
  /** What the Tab says now, from the top. */
  source: () => ReadSource
  /**
   * What the Tab says from where the user is (Work Item 149): only the
   * selection when there is one, otherwise everything, starting at the
   * sentence holding the caret. Null when nothing follows the caret.
   */
  sourceHere: () => ReadSource | null
}

/** The Tabs that can be read, by panel id. */
const readables = new Map<string, Readable>()

/** Makes a Tab readable while it is mounted; a read of it ends when it goes. */
export function useReadable(tabId: string, readable: Readable) {
  useEffect(() => {
    readables.set(tabId, readable)
    return () => {
      if (readables.get(tabId) === readable) readables.delete(tabId)
      readAloud.stopTab(tabId)
    }
    // The readable reads through refs, so the first one serves for the Tab's life.
  }, [tabId])
}

export const canRead = (tabId: string | undefined) => tabId !== undefined && readables.has(tabId)

/**
 * Reads a Tab aloud: from the top (⌘⇧U on the active Tab), or with `here`
 * from the caret, or only the selection (⌘⌥U, Work Item 149). With no voice
 * connected it says so and plays nothing; a Tab that isn't text says so too.
 * A read already under way gives way to the new one, so pressing either key
 * again starts over from where the caret or selection is now.
 */
export async function readTab(tabId: string | undefined, from: 'top' | 'here' = 'top'): Promise<void> {
  const readable = tabId === undefined ? undefined : readables.get(tabId)
  if (tabId === undefined || !readable) return readAloud.notify({ kind: 'problem', text: 'This Tab can’t be read aloud.' })
  let setUp: boolean
  try {
    setUp = isReadAloudSetUp(await window.desktop.readAloud.settings())
  } catch (error) {
    return readAloud.notify({ kind: 'problem', text: error instanceof Error ? error.message : String(error) })
  }
  if (!setUp) return readAloud.notify({ kind: 'setup' })
  const source = from === 'here' ? readable.sourceHere() : readable.source()
  if (!source || source.segments.length === 0) {
    return readAloud.notify({ kind: 'problem', text: from === 'here' ? 'There is nothing to read from here.' : 'There is nothing to read in this Tab.' })
  }
  readAloud.start({ tabId, title: readable.title(), ...source })
}
