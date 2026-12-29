import { CHAT_EFFORTS, CHAT_MODES, DEFAULT_CHAT_DEFAULTS, type ChatDefaults, type ChatEffort, type ChatMode } from './api'

/** Longest model name kept: Claude Code's ids are far shorter, so anything longer isn't one. */
const MAX_MODEL = 200

/** Stored or sent Chat defaults (Work Item 239), shape-checked: an unknown mode is the default one, and an unknown effort or a blank model is dropped. */
export function chatDefaults(value: unknown): ChatDefaults {
  const stored = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const mode = CHAT_MODES.includes(stored.mode as ChatMode) ? (stored.mode as ChatMode) : DEFAULT_CHAT_DEFAULTS.mode
  const model = typeof stored.model === 'string' && stored.model.trim() !== '' && stored.model.length <= MAX_MODEL ? stored.model.trim() : undefined
  const effort = CHAT_EFFORTS.includes(stored.effort as ChatEffort) ? (stored.effort as ChatEffort) : undefined
  return { mode, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}
