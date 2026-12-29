import type { ApprovalDecision } from '../../shared/api'

/**
 * The Chat's answers to an approval as T3's decisions, in the order the Chat shows them (spec §4).
 * T3's `acceptAlways` isn't one of them: the Chat leaves no lasting rule on T3, and Claude takes it as a denial.
 */
export const T3_DECISIONS = {
  allowOnce: 'accept',
  allowForSession: 'acceptForSession',
  deny: 'decline',
  denyAndStop: 'cancel',
} as const satisfies Partial<Record<ApprovalDecision, string>>
export type T3Answer = keyof typeof T3_DECISIONS

/** The answers a request offers: those in its `options`, or all four, T3's own default, when it lists none. */
export function offeredDecisions(options: readonly { decision: string }[] | undefined): T3Answer[] {
  const all = Object.keys(T3_DECISIONS) as T3Answer[]
  return options?.length ? all.filter((answer) => options.some(({ decision }) => decision === T3_DECISIONS[answer])) : all
}
