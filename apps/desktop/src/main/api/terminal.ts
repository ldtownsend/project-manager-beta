import type { DesktopApi } from '../../shared/api'
import type { createTerminals } from '../terminals'
import { workspaceFolder } from '../fileSystem'
import type { WindowContext } from './context'

export type Terminals = ReturnType<typeof createTerminals>

export function terminalApi({ windowId, root }: WindowContext, terminals: Terminals): DesktopApi['terminal'] {
  return {
    spawn: (id, size, cwd = '') => terminals.spawn(windowId, () => workspaceFolder(root(), cwd), id, size),
    write: async (id, data) => terminals.write(windowId, id, data),
    resize: async (id, size) => terminals.resize(windowId, id, size),
    kill: async (id) => terminals.kill(windowId, id),
  }
}
