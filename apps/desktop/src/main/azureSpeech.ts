import { azureSsml, sortVoices, type AzureVoice, type SpeechResult, type VoicesResult } from '../shared/readAloud'

/** Who to ask: the Speech resource's region and its key. */
export interface AzureSpeechAccount {
  region: string
  key: string
}

export interface AzureSpeechOptions {
  /**
   * Stands in for Azure in tests: requests go to `<baseUrl>/<region>/…` rather
   * than `https://<region>.tts.speech.microsoft.com/…`.
   */
  baseUrl?: string
  /** How long one request may take; 20s by default. */
  timeoutMs?: number
}

/** MP3 is small to pass to the page and plays in an audio element at any speed with its pitch kept. */
const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'
const DEFAULT_TIMEOUT_MS = 20_000
/** Azure's answer to too many requests in a minute (the free tier allows 20) or a used-up allowance. The first passes by itself. */
const REFUSING_FOR_NOW = 'Azure Speech is refusing requests for now: too many at once, or this month’s allowance is used up.'

interface AzureVoiceRow {
  ShortName?: string
  DisplayName?: string
  Locale?: string
  LocaleName?: string
  Gender?: string
}

/**
 * Azure Speech over its REST endpoints (Work Item 152): the voices a region
 * offers, and speech for some text. Every failure comes back as a sentence
 * for the Settings view, and none of them carries the key.
 */
export function createAzureSpeech(options: AzureSpeechOptions = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const urlFor = (region: string, path: string) =>
    options.baseUrl ? `${options.baseUrl}/${region}${path}` : `https://${region}.tts.speech.microsoft.com${path}`

  /** Asks Azure, and answers with its response or, when it isn't a success, with what went wrong. */
  async function ask(account: AzureSpeechAccount, path: string, init: RequestInit): Promise<Response | string> {
    let response: Response
    try {
      response = await fetch(urlFor(account.region, path), {
        ...init,
        headers: { ...init.headers, 'Ocp-Apim-Subscription-Key': account.key, 'User-Agent': 'project-manager' },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return 'Azure Speech took too long to answer.'
      // A region that doesn't exist has no host, which looks the same as no network.
      return `Azure Speech couldn’t be reached in region “${account.region}”. Check the region’s spelling and the network connection.`
    }
    if (response.ok) return response
    // Drain the body so the connection is freed.
    await response.arrayBuffer().catch(() => {})
    if (response.status === 401 || response.status === 403) {
      return `Azure didn’t accept the key for region “${account.region}”. Check both in the Azure portal, under Keys and Endpoint.`
    }
    if (response.status === 429) return REFUSING_FOR_NOW
    if (response.status === 400) return 'Azure Speech refused the request. The voice may not be offered in this region.'
    return `Azure Speech answered with an error (${response.status}).`
  }

  /** The English voices the region offers, sorted for the picker. Costs no characters, so it also serves to check a key. */
  async function voices(account: AzureSpeechAccount): Promise<VoicesResult> {
    const response = await ask(account, '/cognitiveservices/voices/list', { method: 'GET' })
    if (typeof response === 'string') return { status: 'failed', problem: response }
    let rows: AzureVoiceRow[]
    try {
      rows = (await response.json()) as AzureVoiceRow[]
      if (!Array.isArray(rows)) throw new Error('not a list')
    } catch {
      return { status: 'failed', problem: 'Azure Speech’s list of voices couldn’t be read.' }
    }
    const english: AzureVoice[] = rows.flatMap((row) =>
      row.ShortName && row.Locale?.startsWith('en-')
        ? [{ name: row.ShortName, displayName: row.DisplayName ?? row.ShortName, locale: row.Locale, localeName: row.LocaleName ?? row.Locale, gender: row.Gender ?? '' }]
        : [],
    )
    return { status: 'ok', voices: sortVoices(english) }
  }

  /** Speech for `text` in `voice`: text in, one audio file out. */
  async function speak(account: AzureSpeechAccount, voice: string, text: string): Promise<SpeechResult> {
    const response = await ask(account, '/cognitiveservices/v1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': OUTPUT_FORMAT },
      body: azureSsml(text, voice),
    })
    // A read waits and asks again when the refusal is one that passes (Work Item 148).
    if (typeof response === 'string') return { status: 'failed', problem: response, ...(response === REFUSING_FOR_NOW ? { retryable: true as const } : {}) }
    try {
      const audio = new Uint8Array(await response.arrayBuffer())
      if (audio.length === 0) return { status: 'failed', problem: 'Azure Speech sent no audio.' }
      return { status: 'ok', audio, mimeType: response.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg' }
    } catch {
      return { status: 'failed', problem: 'The audio from Azure Speech was cut off.' }
    }
  }

  return { voices, speak }
}

export type AzureSpeech = ReturnType<typeof createAzureSpeech>
