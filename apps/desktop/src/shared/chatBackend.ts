import { CHAT_BACKENDS, DEFAULT_CHAT_BACKEND, type ChatBackendId } from './api'

/** A stored or sent Chat backend (Work Item 263), checked: anything unknown is the default one. */
export function chatBackendId(value: unknown): ChatBackendId {
  return CHAT_BACKENDS.find((id) => id === value) ?? DEFAULT_CHAT_BACKEND
}
