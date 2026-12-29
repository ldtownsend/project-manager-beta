import type { DesktopApi } from '../../shared/api'
import { searchWorkspace, workspaceTags } from '../search'
import type { ItemContext } from './context'

export function searchApi({ shared, root, optionalItems }: ItemContext): DesktopApi['search'] {
  return {
    run: async (query, searchOptions) => searchWorkspace(root(), query, searchOptions ?? {}, { ...shared.options, items: optionalItems }),
    tags: async () => workspaceTags(root(), { ...shared.options, items: optionalItems }),
  }
}
