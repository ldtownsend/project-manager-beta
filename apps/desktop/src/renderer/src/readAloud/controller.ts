import type { SpeechResult } from '../../../shared/readAloud'

/** One thing to say, as the controller sees it: the text, and how long to wait after it. */
export interface SpokenSegment {
  text: string
  /** Silence after it, at normal speed, as after a heading. */
  pauseAfterMs?: number
}

/** A read to start: what to say, in which Tab, and how that Tab shows where the read is. */
export interface ReadRequest {
  /** The Tab being read: its panel id. */
  tabId: string
  /** What the Tab holds, by name, for a player to show. */
  title: string
  segments: SpokenSegment[]
  /** Where to start; the first segment by default. */
  startAt?: number
  /** Called with the segment now being read, and with null when the read ends or is stopped. */
  show: (index: number | null) => void
}

/** What the title bar says about Read aloud, apart from a read itself. */
export type ReadAloudNotice =
  /** Read aloud was asked for with no voice connected. */
  | { kind: 'setup' }
  /** A read couldn't start or go on. Stays until dismissed. */
  | { kind: 'problem'; text: string }
  /** Something worth knowing that stopped nothing. Goes by itself. */
  | { kind: 'info'; text: string }

export type ReadAloudState =
  | { status: 'idle'; speed: number; notice: ReadAloudNotice | null }
  | {
      /** `loading`: waiting for the sentence's audio. `paused`: held by the user, whether or not the audio has come. */
      status: 'loading' | 'playing' | 'paused'
      tabId: string
      title: string
      /** The segment being read, and how many there are. */
      index: number
      count: number
      speed: number
      notice: ReadAloudNotice | null
    }

/** One sentence's audio, as the controller plays it; an HTML audio element in the app, a fake in tests. */
export interface AudioPlayer {
  play(): Promise<void>
  pause(): void
  /** Seconds into the audio. */
  getTime(): number
  setSpeed(rate: number): void
  onEnded(listener: () => void): void
  onError(listener: () => void): void
  /** Frees the audio; no listener is called afterwards. */
  dispose(): void
}

export interface ReadAloudControllerOptions {
  /** Speech for some text: `window.desktop.readAloud.speak` in the app. */
  speak: (text: string) => Promise<SpeechResult>
  createPlayer: (audio: Uint8Array, mimeType: string) => AudioPlayer
  /**
   * How many segments past the one playing are asked for ahead; 3 by default. One wasn't enough: the
   * local voice makes speech one request at a time, so a long sentence after a short one wasn't ready
   * when the short one ended, about a second's silence at normal speed (Work Item 190).
   */
  prefetch?: number
  /** How long to wait before asking again when the voice is refusing for now, and how many times; 3s and 10 by default. */
  retryMs?: number
  retries?: number
  /** How long an `info` notice stays; 6s by default. */
  infoMs?: number
}

/** Segments asked for ahead of the one playing (Work Item 190). */
export const DEFAULT_PREFETCH = 3
export const MIN_SPEED = 0.75
export const MAX_SPEED = 3
/** Previous restarts the sentence, unless pressed within this long of its start, when it goes back one. */
export const PREVIOUS_WINDOW_MS = 2000

const clampSpeed = (speed: number) => (Number.isFinite(speed) ? Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed)) : 1)

/**
 * Read aloud's playback for a window (Work Item 148): one read at a time,
 * belonging to no Tab, so it carries on when the Tab changes. It asks for
 * speech a segment at a time and a little ahead, so the first words are heard
 * without waiting for the rest, plays each through an audio player at the
 * chosen speed, and tells the Tab which segment to mark. Everything a player
 * or a shortcut needs is here: start, pause, resume, stop, next, previous,
 * speed, and a state to watch.
 */
export function createReadAloudController(options: ReadAloudControllerOptions) {
  const prefetch = options.prefetch ?? DEFAULT_PREFETCH
  const retryMs = options.retryMs ?? 3000
  const retries = options.retries ?? 10
  const infoMs = options.infoMs ?? 6000

  let speed = 1
  let notice: ReadAloudNotice | null = null
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  /** The read under way, if any. A new object for each read, so late answers to an old one are told apart. */
  let read: {
    request: ReadRequest
    index: number
    /** Each segment's speech, asked for once. */
    speech: Map<number, Promise<SpeechResult>>
    player: AudioPlayer | null
    /** Held by the user. */
    paused: boolean
    /** The gap after a segment, or a wait before asking again. */
    timer: ReturnType<typeof setTimeout> | undefined
  } | null = null

  let state: ReadAloudState = { status: 'idle', speed, notice }
  const listeners = new Set<() => void>()

  function publish() {
    state = read
      ? {
          status: read.paused ? 'paused' : read.player ? 'playing' : 'loading',
          tabId: read.request.tabId,
          title: read.request.title,
          index: read.index,
          count: read.request.segments.length,
          speed,
          notice,
        }
      : { status: 'idle', speed, notice }
    for (const listener of listeners) listener()
  }

  function setNotice(next: ReadAloudNotice | null) {
    clearTimeout(noticeTimer)
    notice = next
    if (next?.kind === 'info') {
      noticeTimer = setTimeout(() => {
        if (notice === next) setNotice(null)
      }, infoMs)
    }
    publish()
  }

  /** Asks for a segment's speech once, asking again for a while when the voice is only refusing for now. */
  function speechFor(current: NonNullable<typeof read>, index: number): Promise<SpeechResult> {
    const asked = current.speech.get(index)
    if (asked) return asked
    const text = current.request.segments[index]!.text
    const attempt = async (left: number): Promise<SpeechResult> => {
      const result = await options.speak(text).catch((error: unknown): SpeechResult => ({ status: 'failed', problem: error instanceof Error ? error.message : String(error) }))
      if (result.status === 'ok' || !result.retryable || left === 0 || read !== current) return result
      await new Promise((resolve) => setTimeout(resolve, retryMs))
      return read === current ? attempt(left - 1) : result
    }
    const speech = attempt(retries)
    current.speech.set(index, speech)
    return speech
  }

  function dropPlayer(current: NonNullable<typeof read>) {
    clearTimeout(current.timer)
    current.timer = undefined
    current.player?.dispose()
    current.player = null
  }

  /** Ends the read: the audio stops and the Tab's mark goes. */
  function end() {
    if (!read) return
    const ended = read
    read = null
    dropPlayer(ended)
    ended.request.show(null)
  }

  function fail(problem: string) {
    end()
    setNotice({ kind: 'problem', text: problem })
  }

  /** Moves the read to a segment: marks it, asks for it and those just after it, and plays it when it comes. */
  function go(index: number) {
    const current = read
    if (!current) return
    if (index >= current.request.segments.length) {
      end()
      publish()
      return
    }
    dropPlayer(current)
    current.index = index
    current.request.show(index)
    publish()
    // The segment to play is asked for first, so nothing ahead of it is in its way.
    const wanted = speechFor(current, index)
    for (let ahead = 1; ahead <= prefetch && index + ahead < current.request.segments.length; ahead++) void speechFor(current, index + ahead)
    void wanted.then((speech) => {
      // The read ended or moved on while this was on its way.
      if (read !== current || current.index !== index) return
      if (speech.status === 'failed') return fail(speech.problem)
      if (speech.notice) setNotice({ kind: 'info', text: speech.notice })
      const player = options.createPlayer(speech.audio, speech.mimeType)
      current.player = player
      player.setSpeed(speed)
      player.onEnded(() => {
        if (read !== current || current.player !== player) return
        const pause = (current.request.segments[index]!.pauseAfterMs ?? 0) / speed
        if (pause <= 0) return go(index + 1)
        current.timer = setTimeout(() => go(index + 1), pause)
      })
      player.onError(() => {
        if (read === current && current.player === player) fail('The audio couldn’t be played.')
      })
      if (!current.paused) void player.play().catch(() => read === current && current.player === player && fail('The audio couldn’t be played.'))
      publish()
    })
  }

  /** Starts a read, ending the one under way. A read of nothing ends at once. */
  function start(request: ReadRequest) {
    end()
    if (notice?.kind !== 'info') setNotice(null)
    const startAt = Math.min(Math.max(0, request.startAt ?? 0), Math.max(0, request.segments.length - 1))
    read = { request, index: startAt, speech: new Map(), player: null, paused: false, timer: undefined }
    go(startAt)
  }

  /** Holds the read where it is. */
  function pause() {
    if (!read || read.paused) return
    read.paused = true
    read.player?.pause()
    publish()
  }

  /** Carries on a held read. */
  function resume() {
    if (!read?.paused) return
    const current = read
    current.paused = false
    const player = current.player
    if (player) void player.play().catch(() => read === current && current.player === player && fail('The audio couldn’t be played.'))
    publish()
  }

  /** Pauses a read that is going, and carries on one that is held. */
  function toggle() {
    if (read?.paused) resume()
    else pause()
  }

  /** Ends the read. */
  function stop() {
    if (!read) return
    end()
    publish()
  }

  /** Ends the read if it is of this Tab: the Tab closed, or its text changed. */
  function stopTab(tabId: string) {
    if (read?.request.tabId === tabId) stop()
  }

  /** Skips to the next segment; from the last one, the read ends. */
  function next() {
    if (read) go(read.index + 1)
  }

  /**
   * Starts the current segment again; pressed within two seconds of its
   * start (or before its audio has come), goes back one, as media players do.
   */
  function previous() {
    if (!read) return
    const elapsedMs = read.player ? (read.player.getTime() / speed) * 1000 : 0
    go(elapsedMs <= PREVIOUS_WINDOW_MS ? Math.max(0, read.index - 1) : read.index)
  }

  /** Sets the speed, held to 0.75× to 3×, for this read and those after it. */
  function setSpeed(next: number) {
    speed = clampSpeed(next)
    read?.player?.setSpeed(speed)
    publish()
  }

  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return {
    start,
    pause,
    resume,
    toggle,
    stop,
    stopTab,
    next,
    previous,
    setSpeed,
    /** Says something in the title bar; null takes it away. */
    notify: setNotice,
    getState: () => state,
    subscribe,
  }
}

export type ReadAloudController = ReturnType<typeof createReadAloudController>
