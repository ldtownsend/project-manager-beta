import { WORKSPACE_SETTINGS_FILE, type DesktopApi } from '../../shared/api'
import { planBoardMove, planQueueRank, type FieldWrite } from '../../shared/boardMoves'
import { heldInState, heldSentence, stateNameProblem, statesProblem } from '../../shared/stateEdits'
import { canBeIn, stateRefusal, type WorkspaceState } from '../../shared/workItems'
import { withStates } from '../repos'
import type { ItemStore } from '../sqliteWorkItems'
import { readWorkItemStates } from '../stateSources'
import type { ItemContext } from './context'

function apply(store: ItemStore, writes: FieldWrite[]) {
  for (const { path, fields } of writes) {
    const item = store.at(path)!
    store.write(item, { ...item, ...fields }, fields.state !== undefined)
  }
  return { written: writes.map(w => w.path) }
}

export function workItemsApi(context: ItemContext): Omit<DesktopApi['workItems'], 'sync'> {
  const { shared, root, items } = context
  const writeStates = (states: readonly WorkspaceState[]) =>
    shared.editWorkspaceFile(context, WORKSPACE_SETTINGS_FILE, text => withStates(text, states))

  async function changeStates(next: readonly WorkspaceState[], from?: string, to?: string, rename = false) {
    const store = await items()
    const clean = next.map(({ name, done }) => ({ name: name.trim(), done }))
    const problem = statesProblem(clean)
    if (problem) throw new Error(problem)
    const checked = store.checked()
    const written: string[] = []
    for (const { name } of store.states.workspace) {
      if (clean.some(s => s.name === name)) continue
      const held = heldInState(checked, store.states, name)
      if (!held.length) continue
      if (from !== name || to === undefined) throw new Error(`${heldSentence(held.length, name)}. Choose a State to move them to.`)
      if (!clean.some(s => s.name === to)) throw new Error(`${to} isn't another of the Workspace's States.`)
      for (const { item } of held) written.push(item.path)
    }
    await writeStates(clean)
    if (to) {
      // Rebuild the store after writeStates so done flags are computed from the new States.
      const fresh = await items()
      for (const path of written) {
        const item = fresh.at(path)
        if (item && item.state === from) fresh.write(item, { ...item, state: to, done: clean.find(s => s.name === to)!.done }, !rename)
      }
    }
    return { written: written.sort() }
  }
  return {
    importOffers: async () => (await items()).importOffers(),
    decideImport: async (repo, accept) => (await items()).decideImport(repo, accept),
    list: async () => (await items()).checked(),
    states: () => readWorkItemStates(root()),
    stateSources: async () => (await items()).states,
    setStates: async states => { await changeStates(states) },
    renameState: async (from, to) => {
      const { workspace } = (await items()).states
      const index = workspace.findIndex(s => s.name === from)
      if (index === -1) throw new Error(`There's no State called ${from}.`)
      const problem = stateNameProblem(workspace, index, to)
      if (problem) throw new Error(problem)
      return changeStates(workspace.map(s => s.name === from ? { ...s, name: to.trim() } : s), from, to.trim(), true)
    },
    deleteState: async (name, moveTo) => {
      const { workspace } = (await items()).states
      if (!workspace.some(s => s.name === name)) throw new Error(`There's no State called ${name}.`)
      return changeStates(workspace.filter(s => s.name !== name), name, moveTo)
    },
    create: async input => (await items()).create(input),
    open: async path => (await items()).open(path),
    save: async (path, text, options) => (await items()).save(path, text, options),
    move: async move => {
      const store = await items()
      return apply(store, planBoardMove(store.checked(), move, store.states, shared.now()))
    },
    rank: async move => {
      const store = await items()
      return apply(store, planQueueRank(store.checked(), move))
    },
    setState: async (path, state) => (await items()).patch(path, { state }),
    setQueue: async (paths, queue, state) => {
      const store = await items()
      const named = [...new Set(paths)].map(store.at).filter(item => !!item)
      if (state !== undefined) {
        const refused = named.find(item => !canBeIn(store.states, item, state))
        if (refused) throw new Error(stateRefusal(store.states, refused, state))
      }
      const written = []
      for (const item of named) {
        if (item.queue === queue && (state === undefined || item.state === state)) continue
        store.write(item, { ...item, queue, state: state ?? item.state })
        written.push(item.path)
      }
      return { written }
    },
    setDate: async (path, date) => (await items()).patch(path, {
      ...(date.due !== undefined ? { due: date.due ?? undefined } : {}),
      ...(date.scheduled !== undefined ? { scheduled: date.scheduled ?? undefined } : {}),
    }),
    addTimeSpent: async (path, minutes) => {
      const store = await items()
      return store.patch(path, { timeSpent: (store.at(path)?.timeSpent ?? 0) + minutes })
    },
    delete: async path => (await items()).remove(path),
  }
}
