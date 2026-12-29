import { useEffect, useState } from 'react'
import type { SecretsInfo } from '../../../shared/calendarAccounts'
import type { Connection } from '../../../shared/connections'
import { latestOnly } from '../workspaceChanges'

export interface ConnectionsState {
  /** Null until the first answer. */
  connections: Connection[] | null
  secrets: SecretsInfo | null
}

/** Every Connection and how each is doing (Work Item 165), kept current as the main process reports changes on `connections.changed`. */
export function useConnections(): ConnectionsState {
  const [connections, setConnections] = useState<Connection[] | null>(null)
  const [secrets, setSecrets] = useState<SecretsInfo | null>(null)
  const [refresh] = useState(() => latestOnly(async () => setConnections(await window.desktop.connections.list())))
  useEffect(() => {
    refresh()
    window.desktop.connections.secrets().then(setSecrets, () => {})
    return window.desktop.on('connections.changed', refresh)
  }, [refresh])
  return { connections, secrets }
}
