import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import type { ProviderSignInResponse, ProviderSignInStep, ProviderState } from '../../shared/api'
import { T3DisconnectedError, T3RequestError, type T3Client } from './t3Client'

type Client = Pick<T3Client, 'request'>

export interface T3ProvidersOptions {
  /** The live connection to T3, made if need be. One that dropped is never used again. */
  connection(): Promise<Client>
  /** Opens a sign-in page in the user's browser. */
  openExternal(url: string): Promise<void>
  /** The Claude Code version whose newer-version notice the user closed, kept on this machine. */
  dismissal: { load(): Promise<string | undefined>; save(version: string): Promise<void> }
  /** Called with every change, null when T3 can't be reached. */
  onChanged(state: ProviderState | null): void
  /** Between tries to follow T3's status when its stream ended with the connection still up. */
  retryMs?: number
}

const REQUEST_TIMEOUT_MS = 30_000
const RETRY_MS = 1_000
/** The most of a terminal's input that T3 takes at once. */
const TERMINAL_INPUT_LENGTH = 4_096
/** T3 names no documentation for Claude Code, so without a command to show, the card links to Claude Code's own. */
const CLAUDE_DOCS = 'https://code.claude.com/docs/en/setup'
/** Claude Code's own updater, for an install T3 can't tell and so has no command for. */
const CLAUDE_UPDATE = 'claude update'
const CONNECTION_LOST = 'The connection was lost. Sign in again.'

const statusSchema = z.object({
  instanceId: z.string(),
  driver: z.string(),
  enabled: z.boolean(),
  installed: z.boolean(),
  version: z.string().nullable(),
  status: z.string(),
  auth: z.object({ status: z.string() }),
  message: z.string().optional(),
  setup: z.object({ canAuthenticate: z.boolean(), canInstall: z.boolean(), documentationUrl: z.string().optional() }).optional(),
  versionAdvisory: z.object({ status: z.string(), latestVersion: z.string().nullable(), updateCommand: z.string().nullable(), canUpdate: z.boolean().default(false) }).optional(),
  compatibilityAdvisory: z.object({ status: z.string(), message: z.string().nullable(), recommendedVersion: z.string().nullable(), recommendedRange: z.string().nullable() }).optional(),
  updateState: z.object({ status: z.string(), message: z.string().nullable() }).optional(),
})
type ProviderStatus = z.infer<typeof statusSchema>
/** Each Provider is read by itself (`take`), so one the app can't read doesn't hide the others. */
const providersSchema = z.object({ providers: z.array(z.unknown()) })
const claudeSchema = z.looseObject({ driver: z.literal('claudeAgent'), enabled: z.literal(true) })
/** An item of `subscribeServerConfig`: the whole config first, then the Providers whenever one changes. */
const configItemSchema = z.union([z.object({ config: providersSchema }).transform(({ config }) => config), z.object({ payload: providersSchema }).transform(({ payload }) => payload)])

const interactionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('browser'), id: z.string(), url: z.string(), requiresConsent: z.boolean(), acceptsCallback: z.boolean().optional(), callbackKind: z.enum(['url', 'code']).optional() }),
  z.object({ type: z.literal('deviceCode'), id: z.string(), url: z.string(), userCode: z.string() }),
  z.object({ type: z.literal('terminal'), id: z.string(), output: z.string(), outputOffset: z.number().optional() }),
  z.object({ type: z.literal('credentials'), id: z.string(), fields: z.array(z.object({ name: z.string(), label: z.string(), secret: z.boolean() })) }),
  z.object({ type: z.literal('plaintextStorage'), id: z.string() }),
])
type Interaction = z.infer<typeof interactionSchema>
const authSchema = z.object({
  phase: z.string(),
  flowId: z.string().nullable(),
  message: z.string().nullable(),
  methods: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  // A kind of sign-in the app doesn't know leaves the flow with nothing to show but Cancel.
  interaction: interactionSchema.nullish().catch(null),
})
type AuthState = z.infer<typeof authSchema>
const installSchema = z.object({ phase: z.string(), downloadedBytes: z.number(), totalBytes: z.number().nullable(), message: z.string().nullable() })
type InstallState = z.infer<typeof installSchema>

const SIGNING_IN = ['starting', 'waiting', 'verifying'] as const
const isActive = (phase: string): phase is (typeof SIGNING_IN)[number] => (SIGNING_IN as readonly string[]).includes(phase)
const isWebPage = (url: string) => /^https?:\/\//i.test(url)

/**
 * Whether Claude Code can take a message, from T3's status of it, and the one thing that would fix it: only what T3
 * says it can do. `signedOutTurn`: its last turn failed for sign-in, which T3's status doesn't tell when the sign-in has run out.
 */
export function readiness(status: ProviderStatus | undefined, signedOutTurn: boolean): ProviderState {
  if (!status) return { name: 'Claude Code', version: null, help: {}, notReady: { reason: 'other', message: 'It is switched off.' } }
  const { version, setup, versionAdvisory, compatibilityAdvisory } = status
  const docs = { url: setup?.documentationUrl ?? CLAUDE_DOCS }
  const state: ProviderState = { name: 'Claude Code', version, help: docs }
  /** T3's command installs or updates: no help with anything else. */
  const orCommand = versionAdvisory?.updateCommand ? { help: { command: versionAdvisory.updateCommand } } : {}
  const fixWith = (fix: NonNullable<ProviderState['fix']>, can: boolean | undefined) => (can ? { fix } : {})

  if (!status.installed) {
    // T3 hasn't looked yet: its own first check says.
    if (status.status === 'warning') return state
    return { ...state, ...orCommand, notReady: { reason: 'notInstalled' }, ...fixWith('install', setup?.canInstall) }
  }
  if (compatibilityAdvisory?.status === 'unsupported' || compatibilityAdvisory?.status === 'broken') {
    const { recommendedVersion, recommendedRange } = compatibilityAdvisory
    const needs = recommendedVersion ?? recommendedRange?.replace(/^>=\s*([\d.]+)$/, '$1 or newer')
    const update = { help: { command: versionAdvisory?.updateCommand ?? CLAUDE_UPDATE } }
    return { ...state, ...update, notReady: { reason: 'tooOld', ...(needs ? { needs } : {}) }, ...fixWith('update', versionAdvisory?.canUpdate) }
  }
  if (status.auth.status === 'unauthenticated' || signedOutTurn) return { ...state, notReady: { reason: 'signedOut' }, ...fixWith('signIn', setup?.canAuthenticate ?? true) }
  if (status.status === 'error') return { ...state, notReady: { reason: 'other', ...(status.message ? { message: status.message } : {}) } }
  if (versionAdvisory?.status === 'behind_latest' && versionAdvisory.latestVersion) return { ...state, ...orCommand, older: { latest: versionAdvisory.latestVersion, canUpdate: versionAdvisory.canUpdate } }
  return state
}

/** What a sign-in asks of the user, as the card shows it. */
function stepOf(interaction: Interaction | null | undefined): ProviderSignInStep | undefined {
  switch (interaction?.type) {
    case 'browser':
      return isWebPage(interaction.url) ? { type: 'browser', url: interaction.url, ...(interaction.acceptsCallback ? { pasteBack: interaction.callbackKind ?? 'url' } : {}) } : undefined
    case 'deviceCode':
      return isWebPage(interaction.url) ? { type: 'deviceCode', url: interaction.url, userCode: interaction.userCode } : undefined
    case 'terminal':
      return { type: 'terminal', id: interaction.id, output: interaction.output, offset: interaction.outputOffset ?? interaction.output.length }
    case 'credentials':
      return { type: 'credentials', fields: interaction.fields }
    case 'plaintextStorage':
      return { type: 'plaintextStorage' }
    default:
      return undefined
  }
}

/** T3's status, followed on one connection. */
interface Watch {
  client: Client
  stop: AbortController
  /** Resolves with the first status and, where T3 can sign in, where its sign-in stands. */
  ready: Promise<void>
}

/**
 * Whether the Chat's Provider is ready, and its fixes (spec §9; Work Item 274), all through T3's own calls: T3 tells its
 * Providers' status, runs their sign-ins, installs and updates. One for the app, so every window shows the same.
 * Claude Code only, until Feature 261. It does nothing until a Chat on T3 first asks for the state.
 *
 * A fix never rejects: what went wrong is in the state, for the card to show.
 */
export function createT3Providers({ connection, openExternal, dismissal, onChanged, retryMs = RETRY_MS }: T3ProvidersOptions) {
  let watching: Watch | undefined
  let closed = false
  let status: ProviderStatus | undefined
  /** T3 has Claude Code on, but tells its status in a way the app can't read: nothing is known against it. */
  let unreadable = false
  /** T3's sign-in as it last told it; one the app didn't start is nobody's here. */
  let auth: AuthState | undefined
  let signingIn = false
  let signedOutTurn = false
  let working: ProviderState['working']
  let failed: string | undefined
  let dismissed: string | undefined
  /** The page opened by itself, by its interaction's id: once each. */
  let openedFor: string | undefined
  /** The flow T3 was last told to cancel. */
  let cancelledFlow: string | undefined
  /** What a sign-in's terminal is sent, one piece after another. */
  let typing: Promise<void> = Promise.resolve()

  function current(): ProviderState {
    const { older, ...state }: ProviderState = unreadable ? { name: 'Claude Code', version: null, help: { url: CLAUDE_DOCS } } : readiness(status, signedOutTurn)
    const step = signingIn && auth?.phase === 'waiting' ? stepOf(auth.interaction) : undefined
    return {
      ...state,
      ...(older && status?.version !== dismissed ? { older } : {}),
      ...(auth?.methods?.length ? { methods: auth.methods } : {}),
      ...(signingIn ? { signIn: { phase: auth && isActive(auth.phase) ? auth.phase : 'starting', ...(step ? { step } : {}) } } : {}),
      ...(working ? { working } : {}),
      ...(failed !== undefined && (state.notReady || older) ? { failed } : {}),
    }
  }
  const changed = () => {
    if (!closed) onChanged(watching ? current() : null)
  }

  const request = (client: Client, method: string, payload: object) => client.request(method, payload, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })

  function take(providers: unknown[]) {
    const on = providers.filter((each) => claudeSchema.safeParse(each).success)
    const claude = on.map((each) => statusSchema.safeParse(each).data).filter((each) => each !== undefined)
    status = claude.find(({ instanceId }) => instanceId === 'claudeAgent') ?? claude[0]
    unreadable = !status && on.length > 0
  }

  /** Follows T3's status on the live connection, unless it is followed there already. */
  async function watch(): Promise<Client> {
    const client = await connection()
    if (closed) throw new Error('Closed')
    if (watching?.client !== client) begin(client)
    await watching!.ready
    return client
  }

  function begin(client: Client) {
    watching?.stop.abort()
    const stop = new AbortController()
    let first: () => void
    let lost: (error: unknown) => void
    const told = new Promise<void>((resolve, reject) => ([first, lost] = [resolve, reject]))
    const ready = told.then(() => followSignIn(client, stop))
    ready.catch(() => {}) // whoever waits for it is told
    watching = { client, stop, ready }
    const onItem = (item: unknown) => {
      // Other settings of T3's change on this stream too.
      const { data } = configItemSchema.safeParse(item)
      if (!data || watching?.stop !== stop) return
      take(data.providers)
      first()
      changed()
    }
    const end = () => {
      lost(new T3DisconnectedError())
      void over(stop)
    }
    client.request('subscribeServerConfig', { omitKeybindings: true, workspaceSnapshotsOnDemand: true }, { onItem, signal: stop.signal }).then(end, end)
  }

  /** Follows T3's sign-in, and resolves once it is known how that stands. A Provider T3 can't sign in has none. */
  function followSignIn(client: Client, stop: AbortController): Promise<void> {
    if (!status) return Promise.resolve()
    const { instanceId } = status
    return new Promise((resolve) => {
      const onItem = (item: unknown) => {
        if (watching?.stop !== stop) return
        const { data } = authSchema.safeParse(item)
        if (data) onSignIn(data)
        resolve()
      }
      client.request('provider.auth.subscribe', { instanceId }, { onItem, signal: stop.signal }).then(
        () => resolve(),
        () => resolve(),
      )
    })
  }

  /** The stream ended: a sign-in goes with the connection it was made on, and the next connection tells the status anew. */
  async function over(stop: AbortController) {
    if (closed || watching?.stop !== stop) return
    const { client } = watching
    stop.abort()
    watching = undefined
    auth = undefined
    if (signingIn) {
      signingIn = false
      failed = CONNECTION_LOST
    }
    try {
      if ((await connection()) === client) await sleep(retryMs)
      if (!closed) await watch()
    } catch (error) {
      if (error instanceof T3DisconnectedError) return // that connection's own end sees to it
      changed()
    }
  }

  function onSignIn(next: AuthState) {
    auth = { ...next, methods: next.methods ?? auth?.methods }
    if (signingIn && !isActive(next.phase) && next.phase !== 'idle') {
      signingIn = false
      if (next.phase === 'failed') failed = next.message ?? 'The sign-in failed.'
      // T3 checks the account before it says so.
      if (next.phase === 'succeeded') {
        signedOutTurn = false
        failed = undefined
      }
    }
    const { interaction } = next
    if (signingIn && next.phase === 'waiting' && interaction?.type === 'browser' && !interaction.requiresConsent && openedFor !== interaction.id) {
      openedFor = interaction.id
      void attempt(() => openPage(interaction.url))
    }
    changed()
  }

  async function openPage(url: string) {
    if (!isWebPage(url)) throw new Error('The sign-in’s link isn’t a web page, so it wasn’t opened.')
    await openExternal(url)
  }

  /** Runs one step of a fix. What went wrong shows in the card, in place of what went wrong before. */
  async function attempt(step: () => Promise<unknown>): Promise<boolean> {
    failed = undefined
    try {
      await step()
      return true
    } catch (error) {
      failed = (error instanceof T3RequestError && error.reason) || (error instanceof Error ? error.message : String(error))
      return false
    } finally {
      changed()
    }
  }

  /** The sign-in under way, with what it asks of the user; throws when there is none, such as one that just ended. */
  function flow() {
    if (!signingIn || !watching || !status || !auth?.flowId) throw new Error('The sign-in is over. Sign in again.')
    const { client } = watching
    const ids = { instanceId: status.instanceId, flowId: auth.flowId }
    const { interaction } = auth
    const respond = (response: object) => {
      if (!interaction) throw new Error('The sign-in is over. Sign in again.')
      return request(client, 'provider.auth.respond', { ...ids, interactionId: interaction.id, response })
    }
    return { client, ids, interaction, respond }
  }

  /** Sends a sign-in's terminal what was typed, after what was typed before it. */
  function type({ data, binary, size }: Extract<ProviderSignInResponse, { type: 'terminal' }>): Promise<void> {
    const { respond } = flow()
    typing = typing
      .catch(() => {})
      .then(async () => {
        for (let at = 0; at === 0 || at < data.length; at += TERMINAL_INPUT_LENGTH) {
          await respond({ type: 'terminal', data: data.slice(at, at + TERMINAL_INPUT_LENGTH), ...(binary ? { binary } : {}), ...(size && at === 0 ? { size } : {}) })
        }
      })
    return typing
  }

  /** Has T3 install Claude Code, and resolves once that ended; throws T3's reason when it failed. */
  async function runInstall(client: Client, instanceId: string) {
    const stop = new AbortController()
    let started = false
    try {
      const ended = await new Promise<InstallState>((resolve, reject) => {
        const told = (item: unknown) => {
          const { data: state } = installSchema.safeParse(item)
          if (!state) return reject(new Error('How the install is going couldn’t be read.'))
          if (['succeeded', 'failed', 'cancelled'].includes(state.phase)) return resolve(state)
          if (state.phase !== 'idle') working = { fix: 'install', ...(state.totalBytes ? { percent: Math.floor((state.downloadedBytes / state.totalBytes) * 100) } : {}) }
          changed()
        }
        const onItem = (item: unknown) => {
          if (started) return told(item)
          // The first item is how things stood: perhaps an earlier install that failed.
          started = true
          request(client, 'provider.install.start', { instanceId }).then((answer) => answer !== undefined && told(answer)).catch(reject)
        }
        client.request('provider.install.subscribe', { instanceId }, { onItem, signal: stop.signal }).then(() => reject(new T3DisconnectedError()), reject)
      })
      if (ended.phase !== 'succeeded') throw new Error(ended.message ?? 'The install failed.')
    } finally {
      stop.abort()
    }
    await refresh(client, instanceId)
  }

  async function refresh(client: Client, instanceId: string) {
    const { data } = providersSchema.safeParse(await request(client, 'server.refreshProviders', { instanceId, fresh: true }))
    if (data) take(data.providers)
  }

  /** Runs an install or update, one at a time. */
  async function work(fix: 'install' | 'update', run: (client: Client, status: ProviderStatus) => Promise<void>) {
    if (working) return
    working = { fix }
    await attempt(async () => {
      changed()
      try {
        const client = await watch()
        if (!status) throw new Error('Claude Code is switched off.')
        await run(client, status)
      } finally {
        working = undefined
      }
    })
  }

  return {
    /** Whether the Provider is ready, following T3's status from here on; null when T3 can't be reached. */
    async state(): Promise<ProviderState | null> {
      try {
        dismissed ??= await dismissal.load()
        await watch()
        return current()
      } catch {
        return null
      }
    },

    /**
     * Has T3 look again, such as when the user may have signed in or updated outside the app. It also forgets a turn that
     * failed for sign-in: T3's status doesn't tell when such a sign-in is mended, and the user must be able to send again.
     */
    async check(): Promise<void> {
      if (signingIn || working) return
      try {
        const client = await watch()
        if (status) await refresh(client, status.instanceId)
        // The next turn says whether it still fails.
        if (!signingIn) signedOutTurn = false
      } catch (error) {
        console.error("Claude Code's status couldn't be checked:", error)
      }
      changed()
    },

    /** A turn failed because Claude Code is signed out. */
    turnSignedOut() {
      signedOutTurn = true
      changed()
    },
    /** A turn ended well, so Claude Code is signed in. */
    turnWorked() {
      if (!signedOutTurn) return
      signedOutTurn = false
      changed()
    },

    /** Starts a sign-in, in the way named, or T3's default one. The state tells how it goes. */
    async signIn(methodId?: string): Promise<void> {
      if (signingIn) return
      signingIn = true
      const started = await attempt(async () => {
        changed()
        // An earlier sign-in's end is no news of this one.
        if (auth && !isActive(auth.phase)) auth = { ...auth, phase: 'idle', flowId: null, interaction: null }
        const client = await watch()
        if (!status) throw new Error('Claude Code is switched off.')
        const { instanceId } = status
        const { data } = authSchema.safeParse(await request(client, 'provider.auth.start', { instanceId, callbackMode: 'server', ...(methodId ? { methodId } : {}) }))
        // Cancelled before T3 told of its flow.
        if (!signingIn && data?.flowId && data.flowId !== cancelledFlow) await request(client, 'provider.auth.cancel', { instanceId, flowId: data.flowId })
      })
      if (started) return
      signingIn = false
      changed()
    },

    async cancelSignIn(): Promise<void> {
      if (!signingIn) return
      const active = auth && isActive(auth.phase) && auth.flowId ? flow() : undefined
      signingIn = false
      if (active) cancelledFlow = active.ids.flowId
      await attempt(async () => active && request(active.client, 'provider.auth.cancel', active.ids))
    },

    /** Opens the page of a browser or device-code sign-in, having told T3 that the user agreed where it asks. */
    async openSignInPage(): Promise<void> {
      await attempt(async () => {
        const { interaction, respond } = flow()
        if (interaction?.type !== 'browser' && interaction?.type !== 'deviceCode') return
        if (interaction.type === 'browser' && interaction.requiresConsent) await respond({ type: 'browser', action: 'accept' })
        await openPage(interaction.url)
      })
    },

    /** Hands T3 the code or address the browser ended on. */
    async finishSignIn(pasted: string): Promise<void> {
      await attempt(async () => {
        const { client, ids } = flow()
        await request(client, 'provider.auth.complete', { ...ids, callbackUrl: pasted.trim() })
      })
    },

    /** Answers what a sign-in asks: its terminal's input, its form, or where it may keep the sign-in. */
    async respond(response: ProviderSignInResponse): Promise<void> {
      if (response.type !== 'terminal') return void (await attempt(async () => flow().respond(response)))
      // Every key pressed: only one that didn't arrive is news. Those left when the sign-in ends are nobody's.
      try {
        await type(response)
      } catch (error) {
        if (signingIn) await attempt(() => Promise.reject(error))
      }
    },

    install: () => work('install', (client, { instanceId }) => runInstall(client, instanceId)),

    update: () =>
      work('update', async (client, { instanceId, driver }) => {
        // It takes as long as the download does.
        const { providers } = providersSchema.parse(await client.request('server.updateProvider', { provider: driver, instanceId }))
        take(providers)
        const { updateState } = status ?? {}
        if (updateState?.status === 'failed' || updateState?.status === 'unchanged') throw new Error(updateState.message ?? 'The update changed nothing.')
      }),

    /** Closes the newer-version notice on this machine, until Claude Code has another version. */
    async dismissOlder(): Promise<void> {
      if (!status?.version) return
      dismissed = status.version
      changed()
      await dismissal.save(dismissed)
    },

    close() {
      closed = true
      watching?.stop.abort()
      watching = undefined
    },
  }
}

export type T3Providers = ReturnType<typeof createT3Providers>
