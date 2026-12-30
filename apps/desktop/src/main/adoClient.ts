// Azure DevOps through the installed `az` CLI (ADR 0011): no PATs, the same on
// macOS and Windows. Everything the app asks of Azure DevOps goes through here;
// every failure is an AzError saying which kind it is.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  AdoCatalogueField,
  AdoFieldValues,
  AdoNewWorkItem,
  AdoPicklist,
  AdoProject,
  AdoScope,
  AdoState,
  AdoTypeField,
  AdoWorkItem,
  AdoWorkItemChange,
  AzDeviceCode,
  AzHealth,
  AzSignInOutcome,
} from '../shared/ado'
import { adoOrgProblem, adoOrgUrl } from '../shared/workItemsBackend'
import { AzError, azError, conflict, problemOf } from './azErrors'
import type { AzRun, AzRunOptions, AzRunner } from './azRunner'

/** Azure DevOps's application ID in Microsoft Entra: what a token for it is asked for. */
const ADO_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'

const API_VERSION = 'api-version=7.1'

/** The most Work Items one batch request answers. */
const BATCH_SIZE = 200

const PARENT_LINK = 'System.LinkTypes.Hierarchy-Reverse'
const MULTILINE_FIELDS = ['System.Description', 'Microsoft.VSTS.Common.AcceptanceCriteria', 'Microsoft.VSTS.TCM.ReproSteps']
const JSON_PATCH = 'application/json-patch+json'

/** A device code lasts 15 minutes; `az login` ends itself then, and is killed if it doesn't. */
const SIGN_IN_TIMEOUT_MS = 16 * 60_000

/**
 * Microsoft Entra's own wording, which `az login` prints to stderr. Stderr
 * arrives in pieces, so the code counts only once something follows it.
 */
const DEVICE_CODE = /open the page (https:\/\/\S+) and enter the code ([A-Z0-9-]+)(?=\s)/i

/** A Work Item as the REST API answers it, asked with `$expand=relations`. */
interface RestWorkItem {
  id: number
  rev: number
  fields: Record<string, unknown>
  multilineFieldsFormat?: Record<string, string>
  relations?: { rel: string; url: string }[]
}

function workItemOf({ id, rev, fields, multilineFieldsFormat = {}, relations = [] }: RestWorkItem): AdoWorkItem {
  const parent = relations.find((relation) => relation.rel === PARENT_LINK)
  return {
    id,
    rev,
    fields,
    markdownFields: Object.keys(multilineFieldsFormat).filter((name) => multilineFieldsFormat[name]!.toLowerCase() === 'markdown'),
    parentId: parent ? Number(parent.url.slice(parent.url.lastIndexOf('/') + 1)) : null,
  }
}

/** The JSON Patch operations that write these fields, with the Markdown ones marked as such. */
function fieldPatch(fields: AdoFieldValues, markdown: readonly string[]): object[] {
  return [
    ...Object.entries(fields).map(([name, value]) =>
      value === null ? { op: 'remove', path: `/fields/${name}` } : { op: 'add', path: `/fields/${name}`, value },
    ),
    ...markdown.map((name) => ({ op: 'add', path: `/multilineFieldsFormat/${name}`, value: 'Markdown' })),
  ]
}

/** An `az account list` entry: a user in a tenant, under a subscription ID, or the tenant's when it has none. */
interface AzLogin {
  id: string
  tenantId: string
  isDefault: boolean
  user: { name: string }
}

interface AreaNode {
  /** `\\<project>\\Area\\<area>…`: a classification node's path, `Area` being the tree it is in. */
  path: string
  children?: AreaNode[] | null
}

const areaPathOf = (path: string) => {
  const [project, , ...areas] = path.replace(/^\\/, '').split('\\')
  return [project, ...areas].join('\\')
}

/** `org` as `adoOrgUrl` answers it; anything it refuses is never sent a request. */
export function orgUrl(org: string): string {
  const url = adoOrgUrl(org)
  if (!url) throw new AzError('other', adoOrgProblem(org)!)
  return url
}

export function createAdoClient(runner: AzRunner) {
  /** The `az login` started last: its code once printed, how it ended, and whether it still runs. */
  let signingIn: { prompt: Promise<AzDeviceCode>; outcome: Promise<AzSignInOutcome>; abort: AbortController; running: boolean } | null = null

  function startSignIn() {
    const abort = new AbortController()
    let prompted: (code: AzDeviceCode) => void
    let refused: (error: unknown) => void
    const prompt = new Promise<AzDeviceCode>((resolve, reject) => {
      prompted = resolve
      refused = reject
    })
    let printed = ''
    const run = runner.run(['login', '--allow-no-subscriptions', '--use-device-code', '--output', 'none'], {
      signal: abort.signal,
      timeoutMs: SIGN_IN_TIMEOUT_MS,
      onStderr: (chunk) => {
        printed += chunk
        const match = DEVICE_CODE.exec(printed)
        if (match) prompted({ url: match[1]!, code: match[2]! })
      },
    })
    const outcome: Promise<AzSignInOutcome> = run
      .then((result) => {
        if (result.exitCode !== 0) throw azError(result.stderr)
        // A login that needed no code (none is known to) still answers `signIn`.
        refused(new AzError('other', 'az login ended without asking for a code.'))
        return { status: 'signed-in' as const }
      })
      .catch((error: unknown): AzSignInOutcome => {
        const ended = abort.signal.aborted ? new AzError('other', 'The sign-in was cancelled.') : error
        refused(ended)
        return abort.signal.aborted ? { status: 'cancelled' } : { status: 'failed', ...problemOf(ended) }
      })
      .finally(() => {
        started.running = false
      })
    // `signIn` hands `prompt` to its caller; a later failure isn't an unhandled one.
    prompt.catch(() => {})
    const started = { prompt, outcome, abort, running: true }
    return started
  }

  /** Aborted when the app quits, which kills every command still running. */
  const closing = new AbortController()
  /** The folders holding a request body now. A body is Work Item text, so quitting mustn't leave one behind. */
  const bodies = new Set<string>()

  function checkOpen() {
    if (closing.signal.aborted) throw new AzError('other', 'The app is quitting.')
  }

  function cancelSignIn() {
    if (!signingIn?.running) return
    signingIn.abort.abort()
    signingIn.running = false
  }

  /** Runs a command, answering its stdout; a failure is thrown as what it means. */
  async function az(args: string[], options?: AzRunOptions): Promise<string> {
    checkOpen()
    const result: AzRun = await runner.run([...args, '--only-show-errors'], { ...options, signal: closing.signal })
    if (result.exitCode !== 0) throw azError(result.stderr)
    return result.stdout
  }

  const azJson = async <T>(args: string[]): Promise<T> => JSON.parse(await az([...args, '--output', 'json'])) as T

  /** Who `az account show` says is signed in, null when nobody is, and why their login couldn't be checked. */
  async function account(): Promise<Pick<AzHealth, 'account' | 'problem'>> {
    let shown: { tenantId: string; user: { name: string } }
    try {
      shown = await azJson(['account', 'show'])
    } catch (error) {
      if (error instanceof AzError && error.kind === 'signed-out') return { account: null, problem: null }
      throw error
    }
    // `account show` only reads what `az login` saved: ask for a token to learn whether it still works.
    let expired = false
    let problem: AzHealth['problem'] = null
    try {
      await az(['account', 'get-access-token', '--resource', ADO_RESOURCE, '--query', 'expiresOn', '--output', 'tsv'])
    } catch (error) {
      if (error instanceof AzError && error.kind === 'signed-out') expired = true
      else problem = problemOf(error)
    }
    return { account: { user: shown.user.name, tenantId: shown.tenantId, expired }, problem }
  }

  /**
   * A command of the azure-devops extension against `org`. Its "run az login"
   * also stands for no network (it checks each tenant's token over it), so a
   * request that needs no login tells the two apart.
   */
  async function devops<T>(org: string, args: string[]): Promise<T> {
    const url = orgUrl(org)
    try {
      return await azJson<T>([...args, '--org', url, '--detect', 'false'])
    } catch (error) {
      if (!(error instanceof AzError && error.kind === 'signed-out' && /Before you can run Azure DevOps commands/.test(error.detail))) throw error
      const probe = await az(['rest', '--method', 'get', '--url', `${url}/_apis/connectionData`, '--skip-authorization-header']).then(
        () => null,
        (failure) => failure as unknown,
      )
      throw probe instanceof AzError && probe.kind === 'offline' ? probe : error
    }
  }

  /**
   * One REST request through `az rest`, which carries the machine's proxy. The
   * pass-through header is what a personal (MSA) organization needs to accept
   * the token; the other turns a sign-in page into a 401. A body goes in a
   * file, out of reach of any shell's quoting.
   *
   * With no `login`, `az` adds the default login's token itself. It can't for
   * another tenant, so that login's token is asked for and written to its
   * stdin: never an argument, never a file.
   */
  async function send<T>(login: string | undefined, method: 'get' | 'post' | 'patch' | 'delete', url: string, body?: unknown, contentType = 'application/json'): Promise<T> {
    const token =
      login && (await az(['account', 'get-access-token', '--resource', ADO_RESOURCE, '--subscription', login, '--query', 'accessToken', '--output', 'tsv'])).trim()
    checkOpen()
    // Made and noted in one step, so `close` can't miss a folder.
    const folder = body === undefined ? null : mkdtempSync(join(tmpdir(), 'pm-az-'))
    if (folder) bodies.add(folder)
    try {
      const file = folder && join(folder, 'body.json')
      if (file) writeFileSync(file, JSON.stringify(body))
      const printed = await az(
        [
          ...['rest', '--method', method, '--url', url],
          ...(token ? [] : ['--resource', ADO_RESOURCE]),
          ...['--headers', 'X-VSS-ForceMsaPassThrough=true', 'X-TFS-FedAuthRedirect=Suppress', ...(file ? [`Content-Type=${contentType}`] : [])],
          // `az` reads an `@-` argument's value from stdin.
          ...(token ? ['Authorization=@-'] : []),
          ...(file ? ['--body', `@${file}`] : []),
          ...['--output', 'json'],
        ],
        token ? { input: `Bearer ${token}` } : undefined,
      )
      try {
        return JSON.parse(printed) as T
      } catch {
        if (/Sign In/i.test(printed)) throw new AzError('signed-out', undefined, printed)
        throw new AzError('other', 'Azure DevOps answered with something other than JSON.', printed)
      }
    } finally {
      if (folder) {
        await rm(folder, { recursive: true, force: true })
        bodies.delete(folder)
      }
    }
  }

  /** The login (an `az account list` entry's ID) that reaches each organization refusing the default one's token. */
  const logins = new Map<string, string>()
  /** The search for one, shared by the requests refused while it runs. */
  const searches = new Map<string, Promise<string>>()

  /**
   * As the azure-devops extension does, the first other login (a user in a
   * tenant) whose token lists the organization's projects; `refused` is thrown
   * when there is no other to try.
   */
  async function loginReaching(org: string, used: string | undefined, refused: AzError): Promise<string> {
    const known = await azJson<AzLogin[]>(['account', 'list', '--all']).catch(() => [])
    const failed = known.find((login) => (used ? login.id === used : login.isDefault))
    const pair = (login: AzLogin) => `${login.tenantId}\n${login.user.name}`
    const others = new Map(known.filter((login) => !failed || pair(login) !== pair(failed)).map((login) => [pair(login), login.id]))
    for (const login of others.values()) {
      try {
        await send(login, 'get', `${org}/_apis/projects?$top=1&${API_VERSION}`)
        return login
      } catch (error) {
        if (error instanceof AzError && error.kind === 'offline') throw error
      }
    }
    if (others.size === 0) throw refused
    throw new AzError('signed-out', `No signed-in account can reach ${org}. It may belong to another tenant: sign in with az login --tenant <its tenant>.`, refused.detail)
  }

  /** A request to a project's organization, with whichever login reaches it. */
  async function rest<T>(scope: AdoScope, method: 'get' | 'post' | 'patch' | 'delete', url: string, body?: unknown, contentType?: string): Promise<T> {
    const org = orgUrl(scope.org)
    const used = logins.get(org)
    try {
      return await send<T>(used, method, url, body, contentType)
    } catch (error) {
      if (!(error instanceof AzError && error.kind === 'signed-out')) throw error
      logins.delete(org)
      let search = searches.get(org)
      if (!search) {
        search = loginReaching(org, used, error).finally(() => searches.delete(org))
        searches.set(org, search)
      }
      const login = await search
      logins.set(org, login)
      // A refused request did nothing, so sending it again writes once.
      return send<T>(login, method, url, body, contentType)
    }
  }

  /** The project's Work Item Tracking API, e.g. `…/_apis/wit/wiql?api-version=7.1`. */
  const witUrl = ({ org, project }: AdoScope, path: string) => `${orgUrl(org)}/${encodeURIComponent(project)}/_apis/wit/${path}?${API_VERSION}`

  /** A Work Item's own URL, asked with its relations so its Parent is known. */
  const itemUrl = (scope: AdoScope, path: string) => `${witUrl(scope, `workitems/${path}`)}&$expand=relations`

  const parentLink = ({ org }: AdoScope, parentId: number) => ({
    op: 'add',
    path: '/relations/-',
    value: { rel: PARENT_LINK, url: `${orgUrl(org)}/_apis/wit/workItems/${parentId}` },
  })

  const patchItem = async (scope: AdoScope, id: number, patch: object[]) =>
    workItemOf(await rest<RestWorkItem>(scope, 'patch', itemUrl(scope, String(id)), patch, JSON_PATCH))

  return {
    /** Whether `az`, its `azure-devops` extension and a login are there. Never throws. */
    async health(): Promise<AzHealth> {
      const health: AzHealth = { az: null, extension: null, account: null, problem: null }
      try {
        const version = await azJson<{ 'azure-cli': string; extensions?: Record<string, string> }>(['version'])
        health.az = { version: version['azure-cli'] }
        const extension = version.extensions?.['azure-devops']
        health.extension = extension ? { version: extension } : null
        Object.assign(health, await account())
      } catch (error) {
        if (!(error instanceof AzError && error.kind === 'az-missing')) health.problem = problemOf(error)
      }
      return health
    },

    /**
     * Starts `az login` with a device code, answering the page and code to show
     * as soon as it prints them; it runs on until the person has signed in
     * (`waitForSignIn`). One runs at a time: a second call answers its code.
     */
    async signIn(): Promise<AzDeviceCode> {
      checkOpen()
      if (!signingIn?.running) signingIn = startSignIn()
      return signingIn.prompt
    },

    /** How the latest sign-in ends, or ended; `cancelled` when none was started. */
    async waitForSignIn(): Promise<AzSignInOutcome> {
      return signingIn ? signingIn.outcome : { status: 'cancelled' }
    },

    cancelSignIn,

    /**
     * The page and code of the sign-in under way, for a view that wasn't there
     * when it started to show them; null when none is running.
     */
    async pendingSignIn(): Promise<AzDeviceCode | null> {
      const current = signingIn
      if (!current?.running) return null
      const code = await current.prompt.catch(() => null)
      // It may have ended while its code was awaited.
      return current.running ? code : null
    },

    /**
     * For quitting: cancels the sign-in and every command, and removes the
     * request bodies before returning, since the app may not live to see those
     * requests end.
     */
    close(): void {
      cancelSignIn()
      closing.abort()
      for (const folder of bodies) {
        try {
          rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
        } catch {
          // Held open by a command still dying (Windows): the quit goes on.
        }
      }
    },

    /** The organization's projects, by name. */
    async listProjects(org: string): Promise<AdoProject[]> {
      const projects: AdoProject[] = []
      let token: string | null = null
      do {
        const page: { continuationToken: string | null; value: AdoProject[] } = await devops(org, [
          'devops',
          'project',
          'list',
          ...(token ? ['--continuation-token', token] : []),
        ])
        projects.push(...page.value.map(({ id, name }) => ({ id, name })))
        token = page.continuationToken
      } while (token)
      return projects.sort((a, b) => a.name.localeCompare(b.name))
    },

    /** The project's area paths as `System.AreaPath` holds them, the root first, two levels down (the spec's depth). */
    async listAreaPaths({ org, project }: AdoScope): Promise<string[]> {
      const root = await devops<AreaNode>(org, ['boards', 'area', 'project', 'list', '--project', project, '--depth', '2'])
      const paths = (node: AreaNode): string[] => [areaPathOf(node.path), ...(node.children ?? []).flatMap(paths)]
      return paths(root)
    },

    /** The org's authenticated identity, using the same tenant as its Work Items. */
    async currentUser(scope: AdoScope): Promise<string> {
      type Identity = { properties?: Record<string, { $value?: string }>; uniqueName?: string }
      const { authenticatedUser } = await rest<{ authenticatedUser: Identity }>(
        scope, 'get', `${orgUrl(scope.org)}/_apis/connectionData?connectOptions=0`,
      )
      const properties = authenticatedUser?.properties
      const user = properties?.Account?.$value || authenticatedUser?.uniqueName || properties?.Mail?.$value
      if (!user) throw new AzError('other', 'Azure DevOps did not return the signed-in account.')
      return user
    },

    async listTypes(scope: AdoScope): Promise<string[]> {
      const answer = await rest<{ value: { name: string }[] }>(scope, 'get', witUrl(scope, 'workitemtypes'))
      return answer.value.map(({ name }) => name)
    },

    /** The States of one work item type, in the process's order. */
    async listStates(scope: AdoScope, type: string): Promise<AdoState[]> {
      const answer = await rest<{ value: { name: string; category: string }[] }>(scope, 'get', witUrl(scope, `workitemtypes/${encodeURIComponent(type)}/states`))
      return answer.value.map(({ name, category }) => ({ name, category, done: category === 'Completed' }))
    },

    /** The organization's field catalogue: every field's data type, read-only flag and picklist, which no per-type call gives. */
    async listFields(scope: AdoScope): Promise<AdoCatalogueField[]> {
      type Field = Partial<AdoCatalogueField> & { referenceName: string }
      const answer = await rest<{ value: Field[] }>(scope, 'get', `${orgUrl(scope.org)}/_apis/wit/fields?${API_VERSION}`)
      return answer.value.map((field) => ({
        referenceName: field.referenceName,
        name: field.name ?? field.referenceName,
        type: field.type ?? 'unknown',
        readOnly: field.readOnly === true,
        isIdentity: field.isIdentity === true,
        isPicklist: field.isPicklist === true,
        picklistId: field.picklistId ?? null,
      }))
    },

    /** The fields a work item type has, whether each is always required, its default and a built-in list's values, as ADO answers them. */
    async typeFields(scope: AdoScope, type: string): Promise<AdoTypeField[]> {
      type Field = { referenceName: string; name?: string; alwaysRequired?: boolean; defaultValue?: unknown; allowedValues?: unknown[] }
      const url = `${witUrl(scope, `workitemtypes/${encodeURIComponent(type)}/fields`)}&$expand=allowedValues`
      const answer = await rest<{ value: Field[] }>(scope, 'get', url)
      return answer.value.map((field) => ({
        referenceName: field.referenceName,
        name: field.name ?? field.referenceName,
        alwaysRequired: field.alwaysRequired === true,
        defaultValue: field.defaultValue == null || field.defaultValue === '' ? null : String(field.defaultValue),
        allowedValues: (field.allowedValues ?? []).map(String),
      }))
    },

    /** A picklist's items, and whether other values are allowed too. */
    async getPicklist(scope: AdoScope, id: string): Promise<AdoPicklist> {
      const answer = await rest<Partial<AdoPicklist>>(scope, 'get', `${orgUrl(scope.org)}/_apis/work/processes/lists/${encodeURIComponent(id)}?${API_VERSION}`)
      return { id, type: answer.type ?? 'String', items: answer.items ?? [], isSuggested: answer.isSuggested === true }
    },

    /** The IDs a flat WIQL query finds, in its order; `@project` in it is this project. */
    async queryIds(scope: AdoScope, query: string): Promise<number[]> {
      const answer = await rest<{ workItems: { id: number }[] }>(scope, 'post', witUrl(scope, 'wiql'), { query })
      return answer.workItems.map((found) => found.id)
    },

    /** The Work Items with these IDs, with their Parents; one that is gone or unreadable is left out. */
    async getWorkItems(scope: AdoScope, ids: readonly number[]): Promise<AdoWorkItem[]> {
      const items: AdoWorkItem[] = []
      for (let start = 0; start < ids.length; start += BATCH_SIZE) {
        const answer = await rest<{ value: (RestWorkItem | null)[] }>(scope, 'post', witUrl(scope, 'workitemsbatch'), {
          ids: ids.slice(start, start + BATCH_SIZE),
          $expand: 'relations',
          errorPolicy: 'omit',
        })
        items.push(...answer.value.filter((found) => found !== null).map(workItemOf))
      }
      return items
    },

    async createWorkItem(scope: AdoScope, type: string, { fields, markdown, parentId }: AdoNewWorkItem): Promise<AdoWorkItem> {
      const patch = [
        ...fieldPatch(fields, markdown ?? MULTILINE_FIELDS.filter((name) => typeof fields[name] === 'string')),
        ...(parentId ? [parentLink(scope, parentId)] : []),
      ]
      return workItemOf(await rest<RestWorkItem>(scope, 'post', itemUrl(scope, `$${encodeURIComponent(type)}`), patch, JSON_PATCH))
    },

    /** Soft delete only. Azure DevOps keeps the Work Item in the recycle bin. */
    async deleteWorkItem(scope: AdoScope, id: number): Promise<void> {
      await rest(scope, 'delete', witUrl(scope, `workitems/${id}`))
    },

    async updateWorkItem(scope: AdoScope, id: number, { fields, markdown = [], rev }: AdoWorkItemChange): Promise<AdoWorkItem> {
      return patchItem(scope, id, [...(rev === undefined ? [] : [{ op: 'test', path: '/rev', value: rev }]), ...fieldPatch(fields, markdown)])
    },

    /**
     * Puts a Work Item under `parentId`, or under nothing when null. With `rev`,
     * the one the move was made against, a Work Item past it is a `conflict`:
     * someone may have moved it elsewhere.
     */
    async setParent(scope: AdoScope, id: number, parentId: number | null, rev?: number): Promise<AdoWorkItem> {
      const item = await rest<RestWorkItem>(scope, 'get', itemUrl(scope, String(id)))
      if (rev !== undefined && item.rev !== rev) throw conflict()
      const current = workItemOf(item)
      if (current.parentId === parentId) return current
      const at = item.relations?.findIndex((relation) => relation.rel === PARENT_LINK) ?? -1
      // The old link is taken off by its place in the list, which the rev test keeps true.
      return patchItem(scope, id, [
        { op: 'test', path: '/rev', value: item.rev },
        ...(at < 0 ? [] : [{ op: 'remove', path: `/relations/${at}` }]),
        ...(parentId === null ? [] : [parentLink(scope, parentId)]),
      ])
    },
  }
}

export type AdoClient = ReturnType<typeof createAdoClient>
