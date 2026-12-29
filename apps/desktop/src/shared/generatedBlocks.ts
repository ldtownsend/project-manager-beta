// What Settings tells the user about the home repo's generated blocks (Work Item 138).
import type { GeneratedBlockWrite } from './api'

/** The first write to a file tells the user which file the block went into; later writes say nothing. */
export function noticeOf(writes: readonly GeneratedBlockWrite[]): string | null {
  const appended = writes.filter((write) => write.added === 'appended').map((write) => write.file)
  const created = writes.filter((write) => write.added === 'created').map((write) => write.file)
  const list = (files: string[]) => files.join(' and ')
  const parts = [
    ...(appended.length ? [`Added the Repos block to the end of ${list(appended)}.`] : []),
    ...(created.length ? [`Created ${list(created)} with the Repos block.`] : []),
  ]
  return parts.length ? parts.join(' ') : null
}
