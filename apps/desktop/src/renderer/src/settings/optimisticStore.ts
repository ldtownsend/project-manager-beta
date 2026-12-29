// What a Settings page shows of a file it reads and writes: the last read, with
// every change whose write that read may not hold laid over it. So a change
// shows at once, and a read that is older than its write, however late it
// answers, can't take it back. Pure, so it is tested with reads and writes held
// by hand.

interface Change<T> {
  apply: (value: T) => T
  /** When its write ended; null while under way. */
  writtenAt: number | null
}

export function createOptimisticStore<T>(read: () => Promise<T>) {
  /** The last read's answer. */
  let confirmed: T | null = null
  let changes: Change<T>[] = []
  let shown: T | null = null
  /** Puts reads' starts and writes' ends in order. */
  let clock = 0
  let reading = false
  let again = false
  const listeners = new Set<() => void>()

  function show() {
    shown = confirmed === null ? null : changes.reduce<T>((value, change) => change.apply(value), confirmed)
    for (const listener of listeners) listener()
  }

  /** Reads now, or once more after the read under way, so the last one asked for sees everything before it. */
  function refresh() {
    if (reading) {
      again = true
      return
    }
    reading = true
    const startedAt = ++clock
    read()
      .then(
        (value) => {
          confirmed = value
          // A read asked for after a change was written holds it.
          changes = changes.filter((change) => change.writtenAt === null || change.writtenAt > startedAt)
          show()
        },
        () => {},
      )
      .finally(() => {
        reading = false
        if (again) {
          again = false
          refresh()
        }
      })
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        // With no view left, what was read goes stale unwatched: the next view reads it afresh.
        if (listeners.size === 0) confirmed = shown = null
      }
    },
    /** Null until read. */
    value: (): T | null => shown,
    refresh,
    /** Shows `apply`'s change at once and writes it; a failed write takes it back and rejects. */
    change(apply: (value: T) => T, write: () => Promise<void>): Promise<void> {
      const mine: Change<T> = { apply, writtenAt: null }
      changes.push(mine)
      show()
      return write().then(
        () => {
          mine.writtenAt = ++clock
          refresh()
        },
        (error: unknown) => {
          changes = changes.filter((change) => change !== mine)
          show()
          refresh()
          throw error
        },
      )
    },
  }
}
