import { Pause, Play, RotateCcw, Square, Timer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { clockText, clockTooltip, formatElapsed, IDLE_TITLE_BAR_TIMER, msToNextTick, pauseTimer, startTimer, subjectLabel, subjectTooltip, timerElapsed, type ClockSettings, type TimerState } from '../../../shared/clock'
import { stopTitleBarTimer, updateTitleBarTimer, useTitleBarTimer } from './titleBarTimer'

/**
 * Calls `onWake` when the window comes back to the front or is shown again.
 * A background window's timers are slowed and a sleeping computer's stop, so
 * what the title bar shows is read again from the clock at once.
 */
function useOnWake(onWake: () => void) {
  useEffect(() => {
    window.addEventListener('focus', onWake)
    document.addEventListener('visibilitychange', onWake)
    return () => {
      window.removeEventListener('focus', onWake)
      document.removeEventListener('visibilitychange', onWake)
    }
  })
}

/**
 * The title bar's clock (Work Item 191): local time, and the date when
 * Settings says (Work Item 192), read from the machine's clock at each change
 * of the minute (or second), never counted, so it is right after sleep and in
 * a background window. Midnight is the change of a minute, so the date turns over then.
 */
export function TitleBarClock({ settings }: { settings: ClockSettings }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    // Wakes when the shown time changes; a late wake (after sleep) still reads the clock afresh.
    const timeout = window.setTimeout(() => setNow(new Date()), msToNextTick(now, settings.seconds) + 5)
    return () => window.clearTimeout(timeout)
  }, [now, settings.seconds])
  useOnWake(() => setNow(new Date()))
  return (
    // Every zone is in the tooltip too, for those the title bar has no room for (Work Item 193).
    <span aria-label="Clock" role="timer" title={clockTooltip(now, settings)} className="text-muted-foreground min-w-0 truncate text-xs whitespace-pre tabular-nums">
      {clockText(now, settings)}
    </span>
  )
}

const iconButton = 'text-muted-foreground hover:text-foreground hover:bg-background flex size-6 shrink-0 items-center justify-center rounded-md'

/**
 * The title bar's timer (Work Item 197): a stopwatch started, paused and
 * reset by hand. It keeps when it started rather than counting ticks, so
 * what it shows is right after focus changes and sleep. Started here it times
 * nothing; started from a Calendar entry it shows what it times (Work Item 204).
 * Each window has its own, kept until the window closes.
 */
export function TitleBarTimer() {
  const { timer, subject } = useTitleBarTimer()
  const [now, setNow] = useState(() => Date.now())
  const running = timer.status === 'running'
  useEffect(() => {
    if (!running) return
    const interval = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(interval)
  }, [running])
  useOnWake(() => setNow(Date.now()))

  const act = (next: (timer: TimerState, now: number) => TimerState) => {
    const at = Date.now()
    setNow(at)
    updateTitleBarTimer((current) => ({ ...current, timer: next(current.timer, at) }))
  }

  if (timer.status === 'idle') {
    return (
      <button type="button" aria-label="Start timer" title="Start timer" className={iconButton} onClick={() => act(startTimer)}>
        <Timer aria-hidden className="size-4" strokeWidth={1.6} />
      </button>
    )
  }
  return (
    <div role="group" aria-label="Timer" className="flex shrink-0 items-center gap-0.5">
      {subject && (
        <span data-timer-subject title={subjectTooltip(subject)} className="text-muted-foreground max-w-48 truncate px-1 text-xs">
          {subjectLabel(subject)}
        </span>
      )}
      <span aria-label="Elapsed" role="timer" data-status={timer.status} className="px-1 text-xs whitespace-nowrap tabular-nums data-[status=paused]:opacity-60">
        {formatElapsed(timerElapsed(timer, now))}
      </span>
      {running ? (
        <button type="button" aria-label="Pause timer" title="Pause timer" className={iconButton} onClick={() => act(pauseTimer)}>
          <Pause aria-hidden className="size-3.5" strokeWidth={1.6} />
        </button>
      ) : (
        <button type="button" aria-label="Resume timer" title="Resume timer" className={iconButton} onClick={() => act(startTimer)}>
          <Play aria-hidden className="size-3.5" strokeWidth={1.6} />
        </button>
      )}
      {subject?.kind === 'workItem' && (
        // Only a Work Item has somewhere to record the time (Work Item 205).
        <button type="button" aria-label="Stop timer" title={`Stop, and add the time to #${subject.id}'s Time spent`} className={iconButton} onClick={() => void stopTitleBarTimer()}>
          <Square aria-hidden className="size-3" strokeWidth={1.8} />
        </button>
      )}
      <button type="button" aria-label="Reset timer" title="Reset timer" className={iconButton} onClick={() => updateTitleBarTimer(() => IDLE_TITLE_BAR_TIMER)}>
        <RotateCcw aria-hidden className="size-3.5" strokeWidth={1.6} />
      </button>
    </div>
  )
}
