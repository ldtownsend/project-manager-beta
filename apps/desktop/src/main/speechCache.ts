import type { SpeechResult } from '../shared/readAloud'

/** Room for about twenty minutes of the local voice's WAV, or hours of Azure's MP3. */
export const SPEECH_CACHE_BYTES = 64 * 1024 * 1024

type Spoken = Extract<SpeechResult, { status: 'ok' }>

/**
 * The audio already made for a sentence, kept so it is never made twice
 * (Work Item 190): going back a sentence, starting a read again, or reading
 * the same note in another window plays it at once, with no wait and, for
 * Azure Speech, no second paid request. Keyed by the engine and voice that
 * made it and the exact text. Held in memory only, so nothing spoken is
 * written to disk, and the least recently used audio goes first once the
 * cache holds `maxBytes`.
 */
export function createSpeechCache(maxBytes = SPEECH_CACHE_BYTES) {
  const entries = new Map<string, Spoken>()
  let bytes = 0
  const keyOf = (engine: string, voice: string, text: string) => JSON.stringify([engine, voice, text])

  return {
    get(engine: string, voice: string, text: string): Spoken | undefined {
      const key = keyOf(engine, voice, text)
      const found = entries.get(key)
      if (!found) return undefined
      // Used again: to the back of the line.
      entries.delete(key)
      entries.set(key, found)
      return found
    },
    /** Keeps audio made without a problem; one bigger than the whole cache isn't kept. */
    put(engine: string, voice: string, text: string, speech: Spoken) {
      if (speech.notice !== undefined || speech.audio.byteLength > maxBytes) return
      const key = keyOf(engine, voice, text)
      const old = entries.get(key)
      if (old) {
        bytes -= old.audio.byteLength
        entries.delete(key)
      }
      entries.set(key, speech)
      bytes += speech.audio.byteLength
      for (const [oldest, entry] of entries) {
        if (bytes <= maxBytes) break
        entries.delete(oldest)
        bytes -= entry.audio.byteLength
      }
    },
    /** How much audio is kept, for tests. */
    size: () => ({ entries: entries.size, bytes }),
  }
}
