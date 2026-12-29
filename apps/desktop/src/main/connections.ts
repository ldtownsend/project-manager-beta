import type { SecretsInfo } from '../shared/calendarAccounts'
import {
  connectionKind,
  type Connection,
  type ConnectionActionResult,
  type ConnectionFeature,
  type ConnectionInput,
  type ConnectionKind,
  type ConnectionSave,
  type ConnectionStatus,
} from '../shared/connections'

/**
 * What a feature contributes to Connections (Work Item 165): its kinds, and
 * how its Connections are listed, saved, checked, removed and acted on. The
 * feature keeps its own records and secrets; this is the one door to them.
 */
export interface ConnectionHandler {
  feature: ConnectionFeature
  kinds: readonly ConnectionKind[]
  list(): Promise<Connection[]>
  save(input: ConnectionInput): Promise<ConnectionSave>
  test(id: string): Promise<ConnectionStatus>
  remove(id: string): Promise<void>
  act?(id: string, action: string): Promise<ConnectionActionResult>
}

export interface ConnectionsServiceOptions {
  handlers: ConnectionHandler[]
  secretsInfo: () => SecretsInfo
  /** Called after a Connection changes, so windows can ask again. */
  onChanged: () => void
}

/**
 * Connections (Work Item 165): one list, one API group, over each feature's
 * handler. A kind names its handler; an id is found by asking each handler
 * for its list. A new kind is a declaration plus a handler: no second store.
 */
export function createConnectionsService({ handlers, secretsInfo, onChanged }: ConnectionsServiceOptions) {
  const byKind = new Map<ConnectionKind, ConnectionHandler>()
  for (const handler of handlers) for (const kind of handler.kinds) byKind.set(kind, handler)

  async function list(): Promise<Connection[]> {
    const lists = await Promise.all(handlers.map((handler) => handler.list()))
    return lists.flat()
  }

  async function handlerOf(id: string): Promise<ConnectionHandler | undefined> {
    for (const handler of handlers) if ((await handler.list()).some((connection) => connection.id === id)) return handler
    return undefined
  }

  async function save(input: ConnectionInput): Promise<ConnectionSave> {
    const handler = byKind.get(input.kind)
    if (!handler || !connectionKind(input.kind)) return { status: 'rejected', problems: [`There is no connection of kind ${String(input.kind)}.`] }
    const saved = await handler.save(input)
    if (saved.status === 'saved') onChanged()
    return saved
  }

  const add = (input: ConnectionInput) => save({ ...input, id: undefined })
  const change = (input: ConnectionInput) => (input.id ? save(input) : Promise.resolve<ConnectionSave>({ status: 'rejected', problems: ['Which connection to change is missing.'] }))

  async function test(id: string): Promise<ConnectionStatus> {
    const handler = await handlerOf(id)
    if (!handler) return { state: 'failing', summary: 'Gone', error: 'That connection is gone.' }
    const status = await handler.test(id)
    onChanged()
    return status
  }

  async function remove(id: string): Promise<void> {
    const handler = await handlerOf(id)
    if (!handler) return
    await handler.remove(id)
    onChanged()
  }

  async function act(id: string, action: string): Promise<ConnectionActionResult> {
    const handler = await handlerOf(id)
    if (!handler?.act) return { status: 'failed', error: 'That connection is gone.' }
    const result = await handler.act(id, action)
    onChanged()
    return result
  }

  return { list, add, change, test, remove, act, secretsInfo }
}

export type ConnectionsService = ReturnType<typeof createConnectionsService>
