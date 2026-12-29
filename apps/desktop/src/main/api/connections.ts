import type { DesktopApi } from '../../shared/api'
import type { ConnectionsService } from '../connections'

export function connectionsApi(connections: ConnectionsService): DesktopApi['connections'] {
  return {
    list: () => connections.list(),
    add: (input) => connections.add(input),
    change: (input) => connections.change(input),
    test: (id) => connections.test(id),
    remove: (id) => connections.remove(id),
    act: (id, action) => connections.act(id, action),
    secrets: async () => connections.secretsInfo(),
  }
}
