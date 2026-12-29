import type { ChatMode } from '../../shared/api'

/** How far a T3 thread's agent may go unasked. T3 also has `full-access`, its default, which the Chat never uses (spec §4). */
export interface T3Mode {
  runtimeMode: 'approval-required' | 'auto-accept-edits' | 'auto'
  interactionMode: 'default' | 'plan'
}

/** The Chat's permission modes as T3's. Feature 261 adds which Provider honours which. */
export const T3_MODES: Record<ChatMode, T3Mode> = {
  default: { runtimeMode: 'approval-required', interactionMode: 'default' },
  acceptEdits: { runtimeMode: 'auto-accept-edits', interactionMode: 'default' },
  auto: { runtimeMode: 'auto', interactionMode: 'default' },
  plan: { runtimeMode: 'approval-required', interactionMode: 'plan' },
}
