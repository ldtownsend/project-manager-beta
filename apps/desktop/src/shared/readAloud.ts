import type { SecretsInfo } from './calendarAccounts'

/** The Azure voice a new connection starts with: the user's pick (GitHub #127). */
export const DEFAULT_AZURE_VOICE = 'en-GB-RyanNeural'

/** What the Settings view's Test button says. */
export const TEST_PHRASE = 'This is how Read aloud sounds.'

/** How slow and how fast a read can go (Work Item 150), and the speeds the player offers. */
export const MIN_READ_ALOUD_SPEED = 0.75
export const MAX_READ_ALOUD_SPEED = 3
export const READ_ALOUD_SPEEDS: readonly number[] = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]

/** A speed held to what a read can go at; anything that isn't a number is normal speed. */
export function readAloudSpeed(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_READ_ALOUD_SPEED, Math.max(MIN_READ_ALOUD_SPEED, value)) : 1
}

/** A speed as the player shows it: `1.5×`. */
export const speedLabel = (speed: number) => `${speed}×`

/** The longest text one `speak` takes: it is asked for a sentence or a short passage at a time. */
export const MAX_SPEAK_CHARS = 5000

/** Azure Speech as connected on this machine. The key is never part of it. */
export interface AzureSpeechSettings {
  /** The Speech resource's region, as Azure names it: `eastus`, `uksouth`. */
  region: string
  /** The voice's short name: `en-GB-RyanNeural`. */
  voice: string
}

/** The two voices Read aloud can speak in: Azure Speech over the network, or the local model on this machine (Work Item 147). */
export type ReadAloudEngine = 'azure' | 'local'

export const ENGINE_LABEL: Record<ReadAloudEngine, string> = { azure: 'Azure Speech', local: 'The local voice' }

/** The local voice a machine starts with: the user's pick (GitHub #127). */
export const DEFAULT_LOCAL_VOICE = 'bm_daniel'

/** The local model's download, in megabytes, for the button that starts it. */
export const LOCAL_MODEL_DOWNLOAD_MB = 334

/**
 * Where the local model is on this machine: not there, on its way (bytes so
 * far, and the total when the server says), being unpacked, ready to speak,
 * or why the last download failed.
 */
export type LocalModelState =
  | { state: 'absent' }
  | { state: 'downloading'; received: number; total: number | null }
  | { state: 'unpacking' }
  | { state: 'ready' }
  | { state: 'failed'; problem: string }

/** The local voice on this machine (Work Item 147). */
export interface LocalVoiceSettings {
  model: LocalModelState
  /** One of `LOCAL_VOICES` by name: `bm_daniel`. */
  voice: string
}

/** Read aloud's settings on this machine (Work Items 152 and 147). */
export interface ReadAloudSettings {
  /** Null until Azure Speech is connected. */
  azure: AzureSpeechSettings | null
  local: LocalVoiceSettings
  /**
   * The engine reads use now: the one the user switched to while it can speak,
   * otherwise Azure Speech when it is connected, otherwise the local voice
   * when its model is downloaded. Null when neither is set up.
   */
  engine: ReadAloudEngine | null
  /** Where the key is kept, so the Settings view can say so when it is nowhere safe. */
  secrets: SecretsInfo
}

/**
 * Connects Azure Speech, or changes the connection. `key` is the new key; left
 * out, the stored one stays, as when only the voice changes. `voice` left out
 * keeps the current voice, or starts with `DEFAULT_AZURE_VOICE`.
 */
export interface AzureSpeechInput {
  key?: string
  region: string
  voice?: string
}

export type AzureSpeechSave = { status: 'saved'; settings: ReadAloudSettings } | { status: 'rejected'; problems: string[] }

/** One of Azure's voices, for the voice picker. */
export interface AzureVoice {
  /** The short name sent to Azure: `en-GB-RyanNeural`. */
  name: string
  /** The name shown: `Ryan`. */
  displayName: string
  /** `en-GB`. */
  locale: string
  /** `English (United Kingdom)`. */
  localeName: string
  gender: string
}

export type VoicesResult = { status: 'ok'; voices: AzureVoice[] } | { status: 'failed'; problem: string }

/**
 * Speech for some text: the audio file's bytes and its type, or why there is
 * none. `notice` is something the listener should be told about this audio:
 * that it is the local voice because Azure Speech failed (Work Item 147).
 * `retryable` marks a refusal that passes by itself, such as too many requests
 * in a minute, so a read waits and asks again (Work Item 148).
 */
export type SpeechResult =
  | { status: 'ok'; audio: Uint8Array; mimeType: string; notice?: string }
  | { status: 'failed'; problem: string; retryable?: true }

/** Whether Read aloud has a voice to read with: Azure Speech connected, or the local model downloaded (Work Items 148, 147). */
export function isReadAloudSetUp(settings: ReadAloudSettings): boolean {
  return settings.engine !== null
}

/** One of the local model's voices. */
export interface LocalVoice {
  /** The model's own name for it: `bm_daniel`. */
  name: string
  /** Its speaker id in the model. */
  id: number
  /** The name shown: `Daniel`. */
  displayName: string
  /** `British English` or `American English`. */
  accent: string
  gender: 'female' | 'male'
}

/**
 * Kokoro v1.0's English voices, in the order of the model's speaker ids
 * (its `id2speaker` metadata): American women 0 to 10, American men 11 to
 * 19, British women 20 to 23, British men 24 to 27. Its other languages'
 * voices follow from 28 and aren't offered.
 */
const KOKORO_ENGLISH = [
  'af_alloy', 'af_aoede', 'af_bella', 'af_heart', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky',
  'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily',
  'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
] as const

export const LOCAL_VOICES: readonly LocalVoice[] = KOKORO_ENGLISH.map((name, id) => ({
  name,
  id,
  displayName: name.charAt(3).toUpperCase() + name.slice(4),
  accent: name.startsWith('b') ? 'British English' : 'American English',
  gender: name.charAt(1) === 'f' ? 'female' : 'male',
}))

export const localVoice = (name: string): LocalVoice | undefined => LOCAL_VOICES.find((voice) => voice.name === name)

/** The local voices as the picker lists them: British first, as the Azure voices are, then American. */
export function localVoicesByAccent(): [accent: string, voices: LocalVoice[]][] {
  const accents = ['British English', 'American English']
  return accents.map((accent) => [accent, LOCAL_VOICES.filter((voice) => voice.accent === accent)])
}

/** How far a download has got, for the Settings view: `120 of 333 MB (36%)`, or `120 MB` when the total isn't known. */
export function downloadProgress(received: number, total: number | null): string {
  const mb = (bytes: number) => Math.round(bytes / 1_048_576)
  return total && total > 0 ? `${mb(received)} of ${mb(total)} MB (${Math.min(100, Math.floor((received / total) * 100))}%)` : `${mb(received)} MB`
}

/**
 * The engine reads use: the user's choice while that engine can speak,
 * otherwise Azure Speech when connected, otherwise the local voice.
 */
export function engineInUse(preferred: ReadAloudEngine | undefined, can: Record<ReadAloudEngine, boolean>): ReadAloudEngine | null {
  if (preferred && can[preferred]) return preferred
  return can.azure ? 'azure' : can.local ? 'local' : null
}

/**
 * A region becomes part of the host the key is sent to, so it is held to
 * Azure's own form (lowercase letters and digits) and never taken as typed.
 */
const REGION = /^[a-z0-9]{2,40}$/
const VOICE = /^[A-Za-z0-9:-]{1,120}$/

export function tidyAzureInput(input: AzureSpeechInput): AzureSpeechInput {
  const key = input.key?.trim()
  const voice = input.voice?.trim()
  return {
    region: input.region.trim().toLowerCase(),
    ...(key !== undefined ? { key } : {}),
    ...(voice !== undefined ? { voice } : {}),
  }
}

/** What is wrong with a tidied input, in the user's words; empty when nothing is. `needsKey`: no key is stored yet. */
export function checkAzureInput(input: AzureSpeechInput, { needsKey }: { needsKey: boolean }): string[] {
  const problems: string[] = []
  if (input.key === '' || (needsKey && input.key === undefined)) problems.push('Enter the key.')
  if (input.region === '') problems.push('Enter the region.')
  else if (!REGION.test(input.region)) problems.push('A region is lowercase letters and digits with no spaces, such as eastus or uksouth.')
  if (input.voice !== undefined && !VOICE.test(input.voice)) problems.push('That isn’t a voice name.')
  return problems
}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** The language a voice speaks, from its name: `en-GB-RyanNeural` → `en-GB`. */
export function voiceLocale(voice: string): string {
  return /^[a-z]{2,3}-[A-Za-z]{2,4}(?=-)/.exec(voice)?.[0] ?? 'en-US'
}

/** The SSML Azure is sent: the text, escaped, in one voice. */
export function azureSsml(text: string, voice: string): string {
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="${voiceLocale(voice)}">` +
    `<voice name="${escapeXml(voice)}">${AZURE_EXACT_SILENCE}${escapeXml(text)}</voice></speak>`
  )
}

/**
 * No silence of Azure's own before or after a sentence (Work Item 190). Left to itself, Azure put about
 * 230 ms before each sentence and 0.9 to 1.2 s after it, so a read paused over a second between
 * sentences; the gap between them is now the controller's to make (`pauseAfterMs`).
 */
const AZURE_EXACT_SILENCE = '<mstts:silence type="Leading-exact" value="0ms"/><mstts:silence type="Tailing-exact" value="0ms"/>'

/** What sets a voice apart from the plain one of the same name: `HD`, `multilingual`, or nothing. */
const variantOf = (name: string) => (/:DragonHD/.test(name) ? 'HD' : /Multilingual/.test(name) ? 'multilingual' : '')

/** English voices first by country (United Kingdom, then United States, then the rest), then by name, a plain voice before its variants. */
export function sortVoices(voices: AzureVoice[]): AzureVoice[] {
  const rank = (locale: string) => (locale === 'en-GB' ? 0 : locale === 'en-US' ? 1 : 2)
  return [...voices].sort(
    (a, b) =>
      rank(a.locale) - rank(b.locale) ||
      a.localeName.localeCompare(b.localeName) ||
      a.displayName.localeCompare(b.displayName) ||
      variantOf(a.name).localeCompare(variantOf(b.name)) ||
      a.name.localeCompare(b.name),
  )
}

/** A voice as the picker lists it: `Ryan (male)`, or with what sets it apart when two share a name: `Ryan (male, HD)`. */
export function voiceLabel(voice: AzureVoice): string {
  const variant = variantOf(voice.name)
  return `${voice.displayName} (${voice.gender.toLowerCase()}${variant ? `, ${variant}` : ''})`
}
