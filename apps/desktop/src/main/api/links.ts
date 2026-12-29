import type { DesktopApi } from '../../shared/api'
import { chatFolders, linkTargets, resolveFilePath, resolveWikiLink } from '../links'
import { isGeneratedInstructions } from '../t3/t3Projects'
import type { ItemContext } from './context'

export function linksApi({ shared, root, optionalItems }: ItemContext): DesktopApi['links'] {
  return {
    targets: async () => linkTargets(root(), { ...shared.options, items: optionalItems }),
    folders: () => chatFolders(root()),
    resolve: async (target, from) => resolveWikiLink(root(), target, { ...shared.options, items: optionalItems }, from),
    file: async (path, folder, backend) =>
      resolveFilePath(root(), path, {
        folder,
        backend,
        generated: (file) => isGeneratedInstructions(shared.options.userDataDir, file),
        items: optionalItems,
      }),
  }
}
