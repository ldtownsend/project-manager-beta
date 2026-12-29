import { useEffect } from 'react'

const SEARCH_FOR = 'pm:search-for'

/** Shows the Search view searching for `query`, as the editor's right-click Search for "…" does (Work Item 217). */
export function searchWorkspaceFor(query: string) {
  window.dispatchEvent(new CustomEvent<string>(SEARCH_FOR, { detail: query }))
}

/** Calls `onRequest` with each query `searchWorkspaceFor` is given in this window. */
export function useSearchRequests(onRequest: (query: string) => void) {
  useEffect(() => {
    const listener = (event: Event) => onRequest((event as CustomEvent<string>).detail)
    window.addEventListener(SEARCH_FOR, listener)
    return () => window.removeEventListener(SEARCH_FOR, listener)
  }, [onRequest])
}
