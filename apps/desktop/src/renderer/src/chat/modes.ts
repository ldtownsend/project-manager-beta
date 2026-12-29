import type { ChatMode } from '../../../shared/api'

/** The permission modes as the Chat and the Chat defaults in Settings name them, in the order they're offered (Work Items 237, 239). */
export const MODE_LABELS: Record<ChatMode, string> = {
  default: 'Ask before edits',
  acceptEdits: 'Edit automatically',
  plan: 'Plan mode',
  auto: 'Auto mode',
}
