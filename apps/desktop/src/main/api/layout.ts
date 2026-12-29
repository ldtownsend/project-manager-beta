import type { DesktopApi } from '../../shared/api'
import type { WindowContext } from './context'

export function layoutApi({ shared, root }: WindowContext): DesktopApi['layout'] {
  return {
    load: async () => (await shared.store.load()).layouts[root()] ?? null,
    save: async (layout) => {
      const path = root()
      await shared.store.update((state) => ({ ...state, layouts: { ...state.layouts, [path]: layout } }))
    },
    boardRepo: async () => (await shared.store.load()).boardRepos?.[root()] ?? null,
    setBoardRepo: async (repo) => {
      const path = root()
      await shared.store.update((state) => {
        const { [path]: _, ...others } = state.boardRepos ?? {}
        return { ...state, boardRepos: repo === null ? others : { ...others, [path]: repo } }
      })
    },
  }
}
