import { useEffect, useState } from 'react'
import type { WorkspaceInfo } from '../../shared/api'
import { Welcome } from './Welcome'
import { WorkspaceWindow } from './WorkspaceWindow'

export function App() {
  // undefined while asking the main process which Workspace this window holds.
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null | undefined>(undefined)

  useEffect(() => {
    void window.desktop.workspace.current().then(setWorkspace)
  }, [])

  useEffect(() => {
    document.title = workspace ? `${workspace.name} — Project Manager` : 'Project Manager'
  }, [workspace])

  if (workspace === undefined) return null
  if (workspace === null) return <Welcome onOpened={setWorkspace} />
  return <WorkspaceWindow workspace={workspace} />
}
