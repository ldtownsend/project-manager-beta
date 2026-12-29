import {
  checkAzureInput,
  DEFAULT_AZURE_VOICE,
  DEFAULT_LOCAL_VOICE,
  engineInUse,
  localVoice,
  MAX_SPEAK_CHARS,
  tidyAzureInput,
  type AzureSpeechInput,
  type AzureSpeechSave,
  type LocalModelState,
  type ReadAloudEngine,
  type ReadAloudSettings,
  type SpeechResult,
  type VoicesResult,
} from '../shared/readAloud'
import { createAzureSpeech, type AzureSpeechAccount } from './azureSpeech'
import type { SecretStore } from './calendarAccounts'
import { createKokoroEngine, type LocalVoiceEngine } from './localVoice'
import { createLocalVoiceModel, type LocalModelSource } from './localVoiceModel'
import { createSpeechCache } from './speechCache'
import type { createStateStore, StoredReadAloud } from './stateStore'

export interface ReadAloudServiceOptions {
  store: ReturnType<typeof createStateStore>
  /** Where the Azure key is kept: the same store as Calendar account secrets. */
  secrets: SecretStore
  /** Stands in for Azure in tests (see `createAzureSpeech`). */
  azureSpeechUrl?: string
  /** How much audio is kept (Work Item 190): `SPEECH_CACHE_BYTES` by default, 0 for none. */
  speechCacheBytes?: number
  /** The app's data folder, which holds the local voice's model. */
  userDataDir: string
  /** The local voice's engine: Kokoro by default, a fake in tests. */
  localVoiceEngine?: LocalVoiceEngine
  /** Where the local model is downloaded from: the real one by default, a fake server in tests. */
  localModelSource?: LocalModelSource
  /** Called after the settings change, so every window can show them. */
  onChanged: (settings: ReadAloudSettings) => void
}

const NOT_CONNECTED = 'Azure Speech isn’t connected. Connect it in Settings, under Read aloud.'
const NOT_SET_UP = 'Read aloud isn’t set up. Connect Azure Speech or download the local model in Settings, under Read aloud.'

/**
 * Read aloud's engines and their settings (Work Items 152 and 147). `speak`
 * is the whole interface a reader needs, text in and audio out, and two
 * engines answer it.
 *
 * Azure Speech: its region and voice live with the machine state and its key
 * is encrypted before it gets there, as Calendar account secrets are. It is
 * connected, re-keyed and disconnected as a Connection (`saveAzure` and
 * `removeAzure`, through the `azure-speech` handler, Work Item 167); the voice
 * stays Read aloud's own setting. The key
 * is read from the store on every request, so a replaced key is the one used
 * from then on, and it never leaves the main process except to Azure.
 *
 * The local voice: a model downloaded into the app's data folder, which
 * speaks on this machine and sends no text anywhere.
 *
 * Reads use the engine the user switched to while it can speak, otherwise
 * Azure Speech when connected, otherwise the local voice. When Azure fails
 * and the local model is there, the read carries on in the local voice and
 * says so. It never goes the other way: text meant for the local voice is
 * not sent to Azure.
 */
export function createReadAloudService(options: ReadAloudServiceOptions) {
  const { store, secrets, onChanged } = options
  const azure = createAzureSpeech({ baseUrl: options.azureSpeechUrl })
  const engine = options.localVoiceEngine ?? createKokoroEngine()
  /** Audio already made, so a sentence heard before plays at once (Work Item 190). */
  const cache = createSpeechCache(options.speechCacheBytes)
  const model = createLocalVoiceModel({
    userDataDir: options.userDataDir,
    source: options.localModelSource,
    // A download's progress reaches every window as the settings do.
    onChanged: (state) => void stored().then((saved) => onChanged(publicShape(saved, state)), () => {}),
  })

  const stored = async (): Promise<StoredReadAloud> => (await store.load()).readAloud ?? {}
  const publicShape = (state: StoredReadAloud, modelState: LocalModelState): ReadAloudSettings => ({
    azure: state.azure ? { region: state.azure.region, voice: state.azure.voice } : null,
    local: { model: modelState, voice: state.localVoice ?? DEFAULT_LOCAL_VOICE },
    engine: engineInUse(state.engine, { azure: state.azure !== undefined, local: modelState.state === 'ready' }),
    secrets: secrets.info(),
  })

  async function settings(): Promise<ReadAloudSettings> {
    return publicShape(await stored(), await model.state())
  }

  /** The stored connection with its key in the clear, or null when there is none. */
  async function account(): Promise<(AzureSpeechAccount & { voice: string }) | null> {
    const { azure: saved } = await stored()
    return saved ? { region: saved.region, voice: saved.voice, key: await secrets.decrypt(saved.key) } : null
  }

  async function change(next: StoredReadAloud): Promise<ReadAloudSettings> {
    const after = publicShape((await store.update((state) => ({ ...state, readAloud: next }))).readAloud ?? {}, await model.state())
    onChanged(after)
    return after
  }

  /**
   * Connects Azure Speech or changes the connection. The key and region are
   * tried against Azure first, by asking for its voices, so a wrong one is
   * refused here and not found out at the first read.
   */
  async function saveAzure(raw: AzureSpeechInput): Promise<AzureSpeechSave> {
    const existing = (await stored()).azure
    const input = tidyAzureInput(raw)
    const problems = checkAzureInput(input, { needsKey: !existing })
    if (problems.length > 0) return { status: 'rejected', problems }
    if (input.key !== undefined && !secrets.info().available) {
      return { status: 'rejected', problems: ['The key can’t be stored on this machine: the OS keychain isn’t available.'] }
    }
    const key = input.key ?? (await secrets.decrypt(existing!.key))
    const offered = await azure.voices({ region: input.region, key })
    if (offered.status === 'failed') return { status: 'rejected', problems: [offered.problem] }
    const voice = input.voice ?? existing?.voice ?? DEFAULT_AZURE_VOICE
    if (input.voice !== undefined && !offered.voices.some((candidate) => candidate.name === voice)) {
      return { status: 'rejected', problems: [`Azure Speech has no voice “${voice}” in region “${input.region}”.`] }
    }
    const cipher = input.key !== undefined ? await secrets.encrypt(input.key) : existing!.key
    return { status: 'saved', settings: await change({ ...(await stored()), azure: { key: cipher, region: input.region, voice } }) }
  }

  /** Chooses Azure Speech's voice, checked against the voices Azure offers in the connected region. */
  async function saveAzureVoice(voice: unknown): Promise<AzureSpeechSave> {
    const existing = (await stored()).azure
    if (!existing) return { status: 'rejected', problems: [NOT_CONNECTED] }
    if (typeof voice !== 'string') return { status: 'rejected', problems: ['That isn’t a voice name.'] }
    return saveAzure({ region: existing.region, voice })
  }

  /** Disconnects Azure Speech: the key is forgotten. */
  async function removeAzure(): Promise<ReadAloudSettings> {
    const { azure: _gone, ...rest } = await stored()
    return change(rest)
  }

  async function voices(): Promise<VoicesResult> {
    const connected = await account()
    return connected ? azure.voices(connected) : { status: 'failed', problem: NOT_CONNECTED }
  }

  /**
   * Downloads the local voice's model; resolves when it has ended, with the
   * settings then: its model `ready`, `failed` with why, or `absent` when it
   * was cancelled. Progress arrives meanwhile through `onChanged`.
   */
  async function downloadModel(): Promise<ReadAloudSettings> {
    await model.download()
    return settings()
  }

  async function cancelDownload(): Promise<ReadAloudSettings> {
    await model.cancel()
    return settings()
  }

  /** Removes the local model's files: the local voice is off until it is downloaded again. */
  async function removeModel(): Promise<ReadAloudSettings> {
    engine.unload()
    await model.remove()
    return settings()
  }

  /** Chooses the local voice, one of `LOCAL_VOICES` by name. */
  async function saveLocalVoice(voice: unknown): Promise<ReadAloudSettings> {
    if (typeof voice !== 'string' || !localVoice(voice)) throw new Error('That isn’t one of the local voices.')
    return change({ ...(await stored()), localVoice: voice })
  }

  /** Switches reads to an engine. It is used while it can speak; the choice is kept either way. */
  async function useEngine(wanted: unknown): Promise<ReadAloudSettings> {
    if (wanted !== 'azure' && wanted !== 'local') throw new Error('That isn’t one of Read aloud’s engines.')
    return change({ ...(await stored()), engine: wanted satisfies ReadAloudEngine })
  }

  /** Speech for `text` in the chosen voice of the engine in use. */
  async function speak(text: unknown): Promise<SpeechResult> {
    if (typeof text !== 'string' || text.trim() === '') return { status: 'failed', problem: 'There is nothing to read.' }
    if (text.length > MAX_SPEAK_CHARS) return { status: 'failed', problem: 'That is too much text to read in one go.' }
    /** The cached audio for this text in that engine and voice, or what `make` makes, kept when it worked. */
    const cached = async (engineName: ReadAloudEngine, voice: string, make: () => Promise<SpeechResult>): Promise<SpeechResult> => {
      const kept = cache.get(engineName, voice, text)
      if (kept) return kept
      const made = await make()
      if (made.status === 'ok') cache.put(engineName, voice, text, made)
      return made
    }
    const saved = await stored()
    const localReady = (await model.state()).state === 'ready'
    const localVoiceName = saved.localVoice ?? DEFAULT_LOCAL_VOICE
    const speakLocally = () => cached('local', localVoiceName, () => engine.speak(model.dir, localVoiceName, text))
    const inUse = engineInUse(saved.engine, { azure: saved.azure !== undefined, local: localReady })
    if (inUse === null) return { status: 'failed', problem: NOT_SET_UP }
    if (inUse === 'local') return speakLocally()
    // The voice is the stored setting, so the key is only decrypted when Azure has to be asked.
    const fromAzure = await cached('azure', saved.azure!.voice, async () => {
      const connected = (await account())!
      return azure.speak(connected, connected.voice, text)
    })
    if (fromAzure.status === 'ok' || !localReady) return fromAzure
    // Azure failed and the local model is here: carry on in the local voice, and say so.
    const fromLocal = await speakLocally()
    return fromLocal.status === 'ok' ? { ...fromLocal, notice: `${fromAzure.problem} This is the local voice.` } : fromAzure
  }

  return { settings, saveAzure, saveAzureVoice, removeAzure, voices, speak, downloadModel, cancelDownload, removeModel, saveLocalVoice, useEngine, settled: () => model.settled() }
}

export type ReadAloudService = ReturnType<typeof createReadAloudService>
