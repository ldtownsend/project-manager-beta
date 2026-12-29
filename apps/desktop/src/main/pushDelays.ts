import type { PushDelays } from './workItemSync'

/** The longest delay a timer takes; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * `PROJECT_MANAGER_SYNC_TEXT_PUSH_MS`, as `<quiet ms>,<max ms>`: how long text
 * edits wait before a push to Azure DevOps (ADO #582). Undefined, for the
 * defaults, unless it's two whole numbers a timer can take.
 */
export function parsePushDelays(value: string | undefined): PushDelays | undefined {
  const match = /^(\d+),(\d+)$/.exec(value ?? '')
  if (!match) return
  const [quiet, max] = [Number(match[1]), Number(match[2])]
  if ([quiet, max].every(ms => ms > 0 && ms <= MAX_TIMER_MS)) return { quiet, max }
}
