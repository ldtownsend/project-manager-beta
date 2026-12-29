import { z } from 'zod'
import { runT3, type T3Command } from './findT3'
import { createT3Client, type T3Client } from './t3Client'

/** The orchestration protocol the app speaks. */
export const PROTOCOL = 2
const SCOPES = ['orchestration:read', 'orchestration:operate', 'providers:manage', 'settings:write', 'filesystem:read']
/** T3 closes a connection when its session runs out, so this is also how long one lasts before the app connects anew. */
const SESSION_TTL = '1h'
const REQUEST_TIMEOUT_MS = 5000
const COMMAND_TIMEOUT_MS = 15_000

const environmentSchema = z.object({ serverVersion: z.string(), orchestrationProtocolVersion: z.number().default(1) })
const sessionSchema = z.object({ sessionId: z.string().regex(/^[\w-]+$/), token: z.string().min(1) })
const ticketSchema = z.object({ ticket: z.string().min(1) })

/** The version and protocol of a server, asked before signing in. */
export async function checkServer(origin: string): Promise<{ version: string; protocol: number }> {
  const response = await fetch(new URL('/.well-known/t3/environment', origin), { redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`The server's environment answered ${response.status}`)
  const environment = environmentSchema.parse(await response.json())
  return { version: environment.serverVersion, protocol: environment.orchestrationProtocolVersion }
}

/** The server refused the socket for its protocol (HTTP 426). */
export class ProtocolChangedError extends Error {}

/** Issues a session for this app. The token is only ever in memory. */
export async function issueSession(command: T3Command): Promise<z.infer<typeof sessionSchema>> {
  const scopes = SCOPES.flatMap((scope) => ['--scope', scope])
  const output = await runT3(command, ['auth', 'session', 'issue', ...scopes, '--ttl', SESSION_TTL, '--label', 'Project Manager', '--json'], COMMAND_TIMEOUT_MS)
  try {
    return sessionSchema.parse(JSON.parse(output))
  } catch {
    // The parser's own message can quote the output, which may hold the token.
    throw new Error('T3 Code’s answer to signing in couldn’t be read.')
  }
}

export async function revokeSession(command: T3Command, sessionId: string, timeout = COMMAND_TIMEOUT_MS): Promise<void> {
  await runT3(command, ['auth', 'session', 'revoke', sessionId], timeout)
}

/** Trades a session's token for a one-time ticket and opens the socket with it. */
export async function openConnection(origin: string, token: string): Promise<T3Client & { close(): void }> {
  const response = await fetch(new URL('/api/auth/websocket-ticket/rpc', origin), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`The connection ticket answered ${response.status}`)
  const { ticket } = ticketSchema.parse(await response.json())

  const url = new URL('/ws', origin)
  url.searchParams.set('orchestrationProtocol', String(PROTOCOL))
  const asked = new URL(url)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('wsTicket', ticket)
  const socket = new WebSocket(url)
  try {
    await opened(socket)
  } catch (error) {
    socket.close()
    // A WebSocket doesn't say why it was refused; the same address does, asked plainly.
    const refusal = await fetch(asked, { redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch(() => null)
    if (refusal?.status === 426) throw new ProtocolChangedError('The server speaks another protocol')
    throw error
  }
  return createT3Client(socket)
}

function opened(socket: WebSocket): Promise<void> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('The connection timed out')), REQUEST_TIMEOUT_MS)
    const refused = () => {
      clearTimeout(timer)
      fail(new Error('The connection was refused'))
    }
    socket.addEventListener('error', refused, { once: true })
    socket.addEventListener('close', refused, { once: true })
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      done()
    }, { once: true })
  })
}
