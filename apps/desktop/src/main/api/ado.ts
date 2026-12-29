import type { AdoResult } from '../../shared/ado'
import type { DesktopApi } from '../../shared/api'
import type { AdoClient } from '../adoClient'
import { problemOf } from '../azErrors'

/** A failure as a value: an error thrown across IPC keeps only its message, and Settings needs its kind. */
const result = <T>(value: Promise<T>): Promise<AdoResult<T>> =>
  value.then(
    (answer) => ({ status: 'ok', value: answer }),
    (error: unknown) => ({ status: 'failed', ...problemOf(error) }),
  )

export function adoApi(ado: AdoClient): DesktopApi['ado'] {
  return {
    health: () => ado.health(),
    signIn: () => result(ado.signIn()),
    waitForSignIn: () => ado.waitForSignIn(),
    cancelSignIn: async () => ado.cancelSignIn(),
    pendingSignIn: () => ado.pendingSignIn(),
    projects: (org) => result(ado.listProjects(org)),
    areaPaths: (scope) => result(ado.listAreaPaths(scope)),
  }
}
