import { useEffect, useState } from 'react'
import type { AdoProject, AdoResult, AdoScope } from '../../../shared/ado'

/** `az` calls under way, so rows asking for the same list share one. */
const underWay = new Map<string, Promise<AdoResult<unknown>>>()

export interface AzList<T> {
  /** Null until answered, and when it failed or there is nothing to ask. */
  items: T[] | null
  /** Why `az` couldn't answer. */
  problem: string | null
  retry: () => void
}

/** A list from Azure DevOps, asked again when `key` (what it is a list of) changes; null asks nothing. */
function useAzList<T>(key: string | null, ask: () => Promise<AdoResult<T[]>>): AzList<T> {
  const [asked, setAsked] = useState(0)
  const [answer, setAnswer] = useState<{ of: string; result: AdoResult<T[]> } | null>(null)
  const of = key === null ? null : `${asked}\n${key}`
  useEffect(() => {
    if (key === null) return
    let current = true
    let call = underWay.get(key) as Promise<AdoResult<T[]>> | undefined
    if (!call) {
      call = ask().finally(() => underWay.delete(key))
      underWay.set(key, call)
    }
    call.then(
      (result) => current && setAnswer({ of: `${asked}\n${key}`, result }),
      (error: unknown) => current && setAnswer({ of: `${asked}\n${key}`, result: { status: 'failed', kind: 'other', message: String(error) } }),
    )
    return () => {
      current = false
    }
    // `ask` asks for what `key` names, so the key alone says when to ask again.
  }, [key, asked])
  const result = answer && answer.of === of ? answer.result : null
  return {
    items: result?.status === 'ok' ? result.value : null,
    problem: result?.status === 'failed' ? result.message : null,
    retry: () => setAsked((n) => n + 1),
  }
}

/** The organization's projects; nothing is asked for a null `org`. */
export const useProjects = (org: string | null): AzList<AdoProject> =>
  useAzList(org === null ? null : `projects\n${org}`, () => window.desktop.ado.projects(org!))

/** The project's area paths; nothing is asked for a null scope. */
export const useAreaPaths = (scope: AdoScope | null): AzList<string> =>
  useAzList(scope === null ? null : `areas\n${scope.org}\n${scope.project}`, () => window.desktop.ado.areaPaths(scope!))
