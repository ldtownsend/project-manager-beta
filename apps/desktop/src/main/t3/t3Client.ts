/** What a request may carry besides its payload. */
export interface T3RequestOptions {
  /** Takes each item of a streamed answer, in order. */
  onItem?: (item: unknown) => void
  /** Ends the request, such as a subscription, which otherwise stays open. */
  signal?: AbortSignal
}

/** A live, signed-in connection to a T3 server. It never comes back once closed: ask the service for the next one. */
export interface T3Client {
  /** The server's HTTP address, where it serves what `assets.createUrl` names. */
  readonly origin: string
  /** Calls a T3 method (`orchestration.dispatchCommand`, `server.getConfig`, …); resolves with its result, for a stream once it ends. */
  request(method: string, payload?: unknown, options?: T3RequestOptions): Promise<unknown>
  /** Calls back once, when the connection is gone. Returns how to stop listening. */
  onClose(listener: () => void): () => void
}

/** T3 refused or failed a request; `cause` is what it said, as sent, and `reason` its words for the user, if any. */
export class T3RequestError extends Error {
  readonly reason: string | undefined
  constructor(
    readonly method: string,
    cause: unknown,
  ) {
    const reason = textIn(cause, 'message') ?? textIn(cause, 'detail') ?? textIn(cause, 'reason')
    super(`${method} failed: ${reason ?? 'no reason given'}`, { cause })
    this.reason = reason
    this.name = 'T3RequestError'
  }
}

/** The connection went away with the request unanswered. */
export class T3DisconnectedError extends Error {
  constructor() {
    super('Disconnected')
    this.name = 'T3DisconnectedError'
  }
}

interface Job {
  method: string
  onItem?: (item: unknown) => void
  resolve(value: unknown): void
  reject(error: unknown): void
}

type ServerMessage =
  | { _tag: 'Chunk'; requestId: string; values: unknown[] }
  | { _tag: 'Exit'; requestId: string; exit: { _tag: 'Success'; value?: unknown } | { _tag: 'Failure'; cause?: unknown } }

/**
 * Speaks T3's wire format, Effect RPC as JSON, on an open socket: many requests
 * and streams share it, told apart by ID, and each chunk of a stream is
 * acknowledged before T3 sends more.
 */
export function createT3Client(socket: WebSocket): T3Client & { close(): void } {
  let lastId = 0
  let open = true
  const jobs = new Map<string, Job>()
  const closeListeners = new Set<() => void>()
  const send = (message: object) => socket.send(JSON.stringify(message))

  function closed() {
    if (!open) return
    open = false
    for (const job of jobs.values()) job.reject(new T3DisconnectedError())
    jobs.clear()
    for (const listener of [...closeListeners]) listener()
  }

  function receive(message: ServerMessage) {
    const job = jobs.get(message.requestId)
    if (message._tag === 'Chunk') {
      // Acknowledged even when nobody waits for it any more, or T3 would hold the stream.
      send({ _tag: 'Ack', requestId: message.requestId })
      for (const item of message.values) {
        try {
          job?.onItem?.(item)
        } catch (error) {
          console.error(`An item of ${job?.method} couldn't be handled:`, error)
        }
      }
    } else if (message._tag === 'Exit' && job) {
      jobs.delete(message.requestId)
      if (message.exit._tag === 'Success') job.resolve(message.exit.value)
      else job.reject(new T3RequestError(job.method, message.exit.cause))
    }
  }

  function close() {
    socket.close()
    closed()
  }

  socket.addEventListener('close', closed)
  socket.addEventListener('error', close)
  socket.addEventListener('message', ({ data }) => {
    if (!open) return
    let message: ServerMessage
    try {
      message = JSON.parse(String(data)) as ServerMessage
    } catch {
      return close()
    }
    receive(message)
  })

  return {
    origin: socket.url ? new URL(socket.url).origin.replace(/^ws/, 'http') : '',
    request: (method, payload = {}, { onItem, signal } = {}) =>
      new Promise((resolve, reject) => {
        if (!open || socket.readyState !== WebSocket.OPEN) return reject(new T3DisconnectedError())
        if (signal?.aborted) return reject(signal.reason)
        const id = String(++lastId)
        const abort = () => {
          if (!jobs.delete(id)) return
          send({ _tag: 'Interrupt', requestId: id })
          reject(signal?.reason)
        }
        const settle = <T,>(done: (value: T) => void) => (value: T) => {
          signal?.removeEventListener('abort', abort)
          done(value)
        }
        jobs.set(id, { method, onItem, resolve: settle(resolve), reject: settle(reject) })
        signal?.addEventListener('abort', abort, { once: true })
        send({ _tag: 'Request', id, tag: method, payload, headers: [] })
      }),
    onClose(listener) {
      closeListeners.add(listener)
      return () => closeListeners.delete(listener)
    },
    close,
  }
}

/** The first text under `key` in a failure, wherever T3 put it: errors say why as a `message`, a `detail` or a `reason`. */
function textIn(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const own = (value as Record<string, unknown>)[key]
  if (typeof own === 'string') return own
  for (const each of Object.values(value)) {
    const text = textIn(each, key)
    if (text) return text
  }
  return undefined
}
