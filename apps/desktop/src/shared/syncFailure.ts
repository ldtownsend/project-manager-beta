// Why an Azure DevOps push is held (ADO #582): the sync engine writes these
// reasons, and the Board's sync banner reads them.

/** A reason starting with this holds its change until the user chooses. */
export const CONFLICT = 'Conflict: '
export const DELETE_CONFLICT = `${CONFLICT}This Work Item changed in Azure DevOps before deletion.`
export const OUT_OF_SCOPE = `${CONFLICT}Work Item deleted or moved out of scope.`
/** Between a held reason and why sending it anyway then failed. */
export const THEN = ' — '

const list = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!

/** The banner's button that sends a held change. */
type Send = 'Retry' | 'Overwrite ADO' | 'Delete from ADO'

/**
 * What the banner says of a held change, and what its button that sends it is
 * called: one that would write over, or delete, what changed in Azure DevOps says so.
 */
export function describeSyncFailure(reason: string): { message: string; send: Send } {
  if (!reason.startsWith(CONFLICT)) return { message: reason, send: 'Retry' }
  const [held, ...then] = reason.split(THEN) as [string, ...string[]]
  const plain = held.slice(CONFLICT.length)
  const conflict = (message: string, send: Send) => ({ message: [message, ...then].join(' '), send })
  // Retry only looks for it again: there is nothing there to write over.
  if (held === OUT_OF_SCOPE) return conflict(plain, 'Retry')
  if (held === DELETE_CONFLICT) return conflict(plain, 'Delete from ADO')
  return conflict(`${list(plain.split(', '))} changed both here and in Azure DevOps.`, 'Overwrite ADO')
}
