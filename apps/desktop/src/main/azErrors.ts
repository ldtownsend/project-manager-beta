import type { AzErrorKind, AzProblem } from '../shared/ado'

const MESSAGES: Record<Exclude<AzErrorKind, 'conflict' | 'not-found' | 'other'>, string> = {
  'az-missing': 'The Azure CLI (az) isn’t installed on this computer.',
  'extension-missing': 'The Azure CLI’s azure-devops extension isn’t installed. Install it with: az extension add --name azure-devops',
  'signed-out': 'Not signed in to Azure, or the sign-in has expired. Sign in with Azure again.',
  offline: 'Azure DevOps couldn’t be reached. Check the network connection.',
}

/** A failed `az` command, by why. `detail` is what `az` said. */
export class AzError extends Error {
  readonly kind: AzErrorKind
  readonly detail: string

  constructor(kind: AzErrorKind, message?: string, detail = '') {
    super(message ?? MESSAGES[kind as keyof typeof MESSAGES] ?? 'The az command failed.')
    this.name = 'AzError'
    this.kind = kind
    this.detail = detail
  }
}

/** A write against a `rev` the Work Item has moved past. */
export const conflict = (detail = '') => new AzError('conflict', 'The Work Item has changed in Azure DevOps since it was last read.', detail)

/** Any thrown value as what crosses IPC. */
export function problemOf(error: unknown): AzProblem {
  if (error instanceof AzError) return { kind: error.kind, message: error.message }
  return { kind: 'other', message: error instanceof Error ? error.message : String(error) }
}

/**
 * What `az`'s error output means. An answer from Azure DevOps is read first,
 * since its message can say anything; then offline before signed out, since a
 * sign-in that fails for want of a network also mentions `az login`.
 */
export function azError(stderr: string): AzError {
  const detail = stderr.trim()
  const answered = restFailure(detail)
  if (answered) return answered
  if (/extension azure-devops is not installed|requires the extension azure-devops|'(devops|boards)' is (misspelled|not in the)/i.test(detail)) {
    return new AzError('extension-missing', undefined, detail)
  }
  if (/ProxyError|ConnectionError|NewConnectionError|NameResolutionError|Failed to (resolve|establish a new connection)|getaddrinfo failed|Temporary failure in name resolution|nodename nor servname|Name or service not known|Network is unreachable|Max retries exceeded|ConnectTimeout|ReadTimeout|Connection aborted/i.test(detail) && !/CERTIFICATE_VERIFY_FAILED|SSLError/.test(detail)) {
    return new AzError('offline', undefined, detail)
  }
  if (/az login|AADSTS\d+|invalid_grant|Interactive authentication is needed|requires user authentication|TF400813|refresh token (has|is) expired/i.test(detail)) {
    return new AzError('signed-out', undefined, detail)
  }
  return new AzError('other', lastErrorLine(detail), detail)
}

/**
 * A request Azure DevOps refused, which `az rest` prints as
 * `ERROR: <HTTP reason>(<its body>)`; null for anything else. The body is JSON,
 * a page or nothing, which tells it from a `HTTPSConnectionPool(host=…)`.
 */
function restFailure(detail: string): AzError | null {
  const match = /^ERROR: ([A-Za-z .-]+)\(((?:ï»¿|\uFEFF)?\s*(?:[{<].*)?)\)\s*$/ms.exec(detail)
  if (!match) return null
  const [, reason, body] = match as unknown as [string, string, string]
  let answer: { message?: string; typeKey?: string } = {}
  try {
    answer = JSON.parse(body) as typeof answer
  } catch {
    // An HTML page, or nothing: the reason says what it was.
  }
  // An account the organization has never seen is the wrong login too.
  if (reason === 'Unauthorized' || /has not been materialized/.test(body)) return new AzError('signed-out', undefined, detail)
  if (answer.typeKey === 'TestPatchOperationFailedException' || /TF26071/.test(answer.message ?? '')) {
    return conflict(detail)
  }
  if (reason === 'Not Found' || answer.typeKey === 'WorkItemUnauthorizedAccessException') {
    return new AzError('not-found', answer.message ?? 'Azure DevOps has nothing there.', detail)
  }
  return new AzError('other', answer.message ?? `Azure DevOps refused the request: ${reason}.`, detail)
}

function lastErrorLine(detail: string): string {
  const lines = detail.split('\n').map((line) => line.trim()).filter(Boolean)
  const line = lines.findLast((each) => each.startsWith('ERROR:')) ?? lines.at(-1)
  return line?.replace(/^ERROR:\s*/, '') || 'The az command failed, giving no reason.'
}
