import { useSyncExternalStore } from 'react'
import { IDLE_TITLE_BAR_TIMER, timerElapsed, timeSubject, type TimerSubject, type TitleBarTimerState } from '../../../shared/clock'
import { minutesToRecord } from '../../../shared/workItems'
import { announceChanges } from '../workspaceChanges'

// The window's title bar timer (Work Items 197 and 204), held here so the Calendar can start it on an entry.
// One per window, kept until the window closes or reloads.

let state: TitleBarTimerState = IDLE_TITLE_BAR_TIMER
const listeners = new Set<() => void>()

export function updateTitleBarTimer(next: (current: TitleBarTimerState) => TitleBarTimerState) {
  state = next(state)
  for (const listener of listeners) listener()
}

/** Starts the title bar timer from zero on `subject`, replacing the one running. */
export function startTimerOn(subject: TimerSubject) {
  const at = Date.now()
  updateTitleBarTimer(() => timeSubject(subject, at))
}

/**
 * Stops a Work Item's timer (Work Item 205): adds what it counted, to the nearest
 * minute, to the Work Item's Time spent, and resets it. Then tells open tabs and
 * the Calendar about the file written, as the main process never echoes its own writes.
 */
export async function stopTitleBarTimer() {
  const { timer, subject } = state
  updateTitleBarTimer(() => IDLE_TITLE_BAR_TIMER)
  if (subject?.kind !== 'workItem') return
  const minutes = minutesToRecord(timerElapsed(timer, Date.now()))
  if (minutes === 0) return
  const result = await window.desktop.workItems.addTimeSpent(subject.path, minutes)
  if (result.status === 'saved') announceChanges([result.path])
  else console.error(`Couldn't add ${minutes} min to ${subject.path}:`, result)
}

export function useTitleBarTimer(): TitleBarTimerState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}
