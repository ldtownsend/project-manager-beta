import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { LocalModelState } from '../shared/readAloud'
import { LOCAL_MODEL_FILES } from './localVoice'

/** Where the local model comes from: one `.tar.bz2`, and the SHA-256 it must have. */
export interface LocalModelSource {
  url: string
  sha256: string
}

/**
 * Kokoro v1.0, full size, as sherpa-onnx packages it (GitHub #127): 334 MB to
 * download, about 400 MB unpacked. The hash pins the file the app was tested
 * with, so a damaged or swapped download is never unpacked.
 */
export const KOKORO_MODEL: LocalModelSource = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2',
  sha256: '60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4',
}

export interface LocalVoiceModelOptions {
  /** The app's data folder; the model lives in `models/` inside it, never in a Workspace. */
  userDataDir: string
  /** The real model by default; a small stand-in from a fake server in tests. */
  source?: LocalModelSource
  /** Called as a download moves on: often while bytes arrive, and at each change of state. */
  onChanged: (state: LocalModelState) => void
  /** How long a download may go without a byte before it is given up; a minute by default. */
  stallMs?: number
}

const MODEL_FOLDER = 'kokoro-multi-lang-v1_0'
const DEFAULT_STALL_MS = 60_000
/** Progress is reported at most this often while bytes arrive. */
const PROGRESS_EVERY_MS = 250

/**
 * The local voice's model on disk (Work Item 147): whether it is there,
 * downloading it and removing it. A download goes to a temporary folder
 * beside the model's own, is checked against its hash, unpacked with the
 * system's `tar` (macOS, Linux and Windows 10 on all ship one that reads
 * bzip2), checked for the files the engine reads, and only then moved into
 * place in one rename. So the model's folder exists exactly when the model
 * is whole: a cancelled or failed download leaves nothing behind it.
 */
export function createLocalVoiceModel(options: LocalVoiceModelOptions) {
  const source = options.source ?? KOKORO_MODEL
  const stallMs = options.stallMs ?? DEFAULT_STALL_MS
  const modelsDir = join(options.userDataDir, 'models')
  const dir = join(modelsDir, MODEL_FOLDER)
  const tmp = join(modelsDir, `${MODEL_FOLDER}.download`)

  let current: LocalModelState = { state: 'absent' }
  /** The download under way, if any: what cancels it, and its end. */
  let running: { abort: AbortController; tar?: ChildProcess; done: Promise<LocalModelState> } | undefined

  function set(next: LocalModelState) {
    current = next
    options.onChanged(next)
  }

  async function whole(folder: string): Promise<boolean> {
    const found = await Promise.all(LOCAL_MODEL_FILES.map((name) => stat(join(folder, name)).then(() => true, () => false)))
    return found.every(Boolean)
  }

  /** The state now, looking at the disk unless a download is under way or just failed. */
  async function state(): Promise<LocalModelState> {
    if (running || current.state === 'failed') return current
    current = (await whole(dir)) ? { state: 'ready' } : { state: 'absent' }
    return current
  }

  async function fetchArchive(archive: string, abort: AbortController): Promise<string | null> {
    let stalled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        stalled = true
        abort.abort()
      }, stallMs)
    }
    try {
      alive()
      const response = await fetch(source.url, { signal: abort.signal, headers: { 'User-Agent': 'project-manager' } })
      if (!response.ok || !response.body) return `The model’s download answered with an error (${response.status}).`
      const length = Number(response.headers.get('content-length'))
      const total = Number.isFinite(length) && length > 0 ? length : null
      const hash = createHash('sha256')
      const file = createWriteStream(archive)
      let received = 0
      let reported = 0
      set({ state: 'downloading', received, total })
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          alive()
          hash.update(chunk)
          received += chunk.length
          if (!file.write(chunk)) await new Promise<void>((resolve) => file.once('drain', () => resolve()))
          // Elapsed time, so the machine clock: how long since the last report.
          if (Date.now() - reported >= PROGRESS_EVERY_MS) {
            reported = Date.now()
            set({ state: 'downloading', received, total })
          }
        }
      } finally {
        await new Promise<void>((resolve) => file.end(() => resolve()))
      }
      set({ state: 'downloading', received, total })
      if (hash.digest('hex') !== source.sha256) return 'The download didn’t match the model the app expects, so it wasn’t installed.'
      return null
    } catch (error) {
      if (stalled) return 'The model’s download stopped arriving. Check the network connection and try again.'
      if (abort.signal.aborted) throw error
      return 'The model couldn’t be downloaded. Check the network connection and try again.'
    } finally {
      clearTimeout(timer)
    }
  }

  function unpack(archive: string, into: string, onStart: (tar: ChildProcess) => void): Promise<string | null> {
    return new Promise((resolve) => {
      const tar = spawn('tar', ['-xjf', archive, '-C', into], { stdio: ['ignore', 'ignore', 'pipe'] })
      onStart(tar)
      let complaint = ''
      tar.stderr?.on('data', (data: Buffer) => {
        complaint = (complaint + data.toString('utf8')).slice(-400)
      })
      tar.on('error', (error) => resolve(`The model couldn’t be unpacked: this machine’s tar didn’t run (${error.message}).`))
      tar.on('close', (code) => resolve(code === 0 ? null : `The model couldn’t be unpacked${complaint.trim() ? `: ${complaint.trim().split('\n').at(-1)}` : '.'}`))
    })
  }

  async function run(abort: AbortController): Promise<LocalModelState> {
    try {
      await rm(tmp, { recursive: true, force: true })
      const unpacked = join(tmp, 'unpacked')
      await mkdir(unpacked, { recursive: true })
      const archive = join(tmp, 'model.tar.bz2')
      set({ state: 'downloading', received: 0, total: null })
      const failedFetch = await fetchArchive(archive, abort)
      if (failedFetch) return { state: 'failed', problem: failedFetch }
      if (abort.signal.aborted) return { state: 'absent' }

      set({ state: 'unpacking' })
      const failedUnpack = await unpack(archive, unpacked, (tar) => {
        if (running) running.tar = tar
      })
      if (abort.signal.aborted) return { state: 'absent' }
      if (failedUnpack) return { state: 'failed', problem: failedUnpack }

      // The archive holds one folder; take whichever it is, and check it holds what the engine reads.
      const folders = (await readdir(unpacked, { withFileTypes: true })).filter((entry) => entry.isDirectory())
      const root = folders.length === 1 ? join(unpacked, folders[0]!.name) : unpacked
      if (!(await whole(root))) return { state: 'failed', problem: 'The download didn’t hold the model’s files, so it wasn’t installed.' }
      await rm(dir, { recursive: true, force: true })
      await rename(root, dir)
      return { state: 'ready' }
    } catch (error) {
      if (abort.signal.aborted) return { state: 'absent' }
      return { state: 'failed', problem: `The model couldn’t be installed: ${error instanceof Error ? error.message : String(error)}` }
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
    }
  }

  /** Downloads and installs the model; resolves with how it ended. A second call joins the download under way. */
  function download(): Promise<LocalModelState> {
    if (running) return running.done
    const abort = new AbortController()
    const done = run(abort).then((ended) => {
      running = undefined
      set(ended)
      return ended
    })
    running = { abort, done }
    return done
  }

  /** Stops the download under way, leaving nothing behind; resolves once it has stopped. */
  async function cancel(): Promise<void> {
    if (!running) return
    running.abort.abort()
    running.tar?.kill()
    await running.done
  }

  /** Removes the model's files. */
  async function remove(): Promise<void> {
    await cancel()
    await rm(dir, { recursive: true, force: true })
    set({ state: 'absent' })
  }

  return { dir, state, download, cancel, remove, settled: async () => void (await running?.done) }
}

export type LocalVoiceModel = ReturnType<typeof createLocalVoiceModel>
