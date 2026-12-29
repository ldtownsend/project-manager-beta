import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { localVoice, type SpeechResult } from '../shared/readAloud'
import { encodeWav } from './wav'

/**
 * The local voice's engine: speech for some text from the model in a folder.
 * The real one runs Kokoro; tests give the backend a fake.
 */
export interface LocalVoiceEngine {
  /** Speech for `text` in `voice` (a `LOCAL_VOICES` name), from the model unpacked in `modelDir`. */
  speak(modelDir: string, voice: string, text: string): Promise<SpeechResult>
  /** Lets go of the loaded model, before its files are removed. */
  unload(): void
}

/** The files of the unpacked model the engine reads; all must be there for the model to count as downloaded. */
export const LOCAL_MODEL_FILES = ['model.onnx', 'voices.bin', 'tokens.txt', 'lexicon-us-en.txt', 'espeak-ng-data'] as const

/** What the app uses of `sherpa-onnx-node` 1.13.8. */
interface SherpaTts {
  sampleRate: number
  generateAsync(request: { text: string; sid: number; speed: number; enableExternalBuffer: boolean }): Promise<{ samples: Float32Array; sampleRate: number }>
}
interface Sherpa {
  OfflineTts: { createAsync(config: unknown): Promise<SherpaTts> }
}

/**
 * Kokoro v1.0 on `sherpa-onnx-node` (Work Item 147), pinned at 1.13.8: the
 * 2.x releases skip every word outside the model's word list (GitHub #127).
 * The native module is loaded on first use and not when the app starts, so a
 * machine it can't run on still gets the rest of the app, and says why here.
 * The model is loaded once and kept, since loading takes about a second, and
 * speech is made one request at a time, off the main thread.
 */
export function createKokoroEngine(): LocalVoiceEngine {
  let loaded: { modelDir: string; tts: Promise<SherpaTts> } | undefined
  /** The request being spoken, which the next one waits for. */
  let busy: Promise<unknown> = Promise.resolve()

  function load(modelDir: string): Promise<SherpaTts> {
    if (loaded?.modelDir === modelDir) return loaded.tts
    const file = (name: string) => join(modelDir, name)
    const tts = (async () => {
      const sherpa = createRequire(__filename)('sherpa-onnx-node') as Sherpa
      return sherpa.OfflineTts.createAsync({
        model: {
          kokoro: {
            model: file('model.onnx'),
            voices: file('voices.bin'),
            tokens: file('tokens.txt'),
            dataDir: file('espeak-ng-data'),
            // One word list, the American one, for every voice: it is what the voices were chosen by ear with
            // (GitHub #127). The British list beside it repeats most of its words, and loading both logs each repeat.
            lexicon: file('lexicon-us-en.txt'),
          },
          numThreads: Math.max(1, Math.min(4, availableParallelism())),
          provider: 'cpu',
          debug: false,
        },
        maxNumSentences: 1,
      })
    })()
    loaded = { modelDir, tts }
    // A failed load isn't kept: the next request tries again.
    tts.catch(() => {
      if (loaded?.tts === tts) loaded = undefined
    })
    return tts
  }

  async function speakNow(modelDir: string, voice: string, text: string): Promise<SpeechResult> {
    const speaker = localVoice(voice)
    if (!speaker) return { status: 'failed', problem: `The local model has no voice “${voice}”.` }
    let tts: SherpaTts
    try {
      tts = await load(modelDir)
    } catch (error) {
      return { status: 'failed', problem: `The local voice couldn’t start on this machine: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}` }
    }
    try {
      const audio = await tts.generateAsync({ text, sid: speaker.id, speed: 1, enableExternalBuffer: false })
      if (audio.samples.length === 0) return { status: 'failed', problem: 'The local voice made no audio for that text.' }
      return { status: 'ok', audio: encodeWav(audio.samples, audio.sampleRate), mimeType: 'audio/wav' }
    } catch (error) {
      return { status: 'failed', problem: `The local voice failed: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}` }
    }
  }

  return {
    speak(modelDir, voice, text) {
      const next = busy.then(() => speakNow(modelDir, voice, text))
      busy = next.catch(() => {})
      return next
    },
    unload() {
      loaded = undefined
    },
  }
}

/**
 * An engine that answers every request with a fifth of a second of silence:
 * what end-to-end tests give the app in place of Kokoro, whose model is far
 * too big for them. It speaks only from a folder that holds the model's files.
 */
export function createSilentEngine(): LocalVoiceEngine {
  return {
    speak: async (_modelDir, voice) =>
      localVoice(voice)
        ? { status: 'ok', audio: encodeWav(new Float32Array(1600), 8000), mimeType: 'audio/wav' }
        : { status: 'failed', problem: `The local model has no voice “${voice}”.` },
    unload() {},
  }
}
