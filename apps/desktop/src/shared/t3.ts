// The user's installed T3 Code as the main process reports it and the Chat's setup panel shows it (Work Item 266).

/** The oldest T3 Code the Chat runs on: the first with everything the proof of concept used. */
export const MINIMUM_T3_VERSION = '0.1.17'

/** Where the app stands with the user's installed T3 Code. */
export type T3Status =
  /** Nothing has asked for T3 yet. */
  | { status: 'idle' }
  | { status: 'connecting' }
  | { status: 'connected'; version: string }
  /** No `t3` is installed. */
  | { status: 'no-t3' }
  /** The T3 app is installed, but its `t3` command isn't. */
  | { status: 'command-off' }
  /** The `t3` or the server is older than the app needs. */
  | { status: 'too-old'; version: string }
  /** The server speaks another protocol than the app. */
  | { status: 'protocol-changed'; version: string }
  /** Anything else; `reason` is for the log and a detail line. */
  | { status: 'failed'; reason: string }

/** What a message or a Session's resuming fails with when there is no usable T3. The setup panel says why (Work Item 266). */
export const CHAT_NOT_SET_UP = 'The Chat isn’t set up on this computer yet.'
