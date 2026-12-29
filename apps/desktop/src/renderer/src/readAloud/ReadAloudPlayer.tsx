import { useEffect } from 'react'
import { READ_ALOUD_SPEEDS, speedLabel } from '../../../shared/readAloud'
import { useAppSettings } from '../settings/useAppSettings'
import { readAloud, useReadAloudState } from './readAloud'

const control = 'text-muted-foreground hover:text-foreground hover:bg-background flex size-6 shrink-0 items-center justify-center rounded-md'

function Icon({ path }: { path: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="currentColor">
      <path d={path} />
    </svg>
  )
}

/**
 * Read aloud's player (Work Item 150), in the title bar's right slot beside
 * the notice and before the Settings gear. It shows only while something is
 * being read or is paused: back a sentence, play or pause, forward a sentence,
 * stop, the speed, and the name of what is being read, which goes back to its
 * Tab at the sentence. It adds nothing to playback: every control is one of
 * the window's controller's (Work Item 148).
 *
 * It is mounted all the time, shown or not, because it also keeps the
 * controller's speed in step with this machine's setting (`readAloudSpeed`),
 * so a read started before the player has ever shown goes at the chosen speed.
 */
export function ReadAloudPlayer({ onShowTab }: { onShowTab: (tabId: string) => void }) {
  const state = useReadAloudState()
  const { settings, change } = useAppSettings()
  const speed = settings.readAloudSpeed
  useEffect(() => {
    readAloud.setSpeed(speed)
  }, [speed])

  if (state.status === 'idle') return null
  const paused = state.status === 'paused'
  const showTab = () => {
    onShowTab(state.tabId)
    // Once the Tab is on show, bring the sentence being read into view.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const marks = [...document.querySelectorAll<HTMLElement>('.pm-read-aloud, [data-read-aloud-current]')]
        marks.find((mark) => mark.offsetParent !== null)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }),
    )
  }
  // A speed set some other way than from the list still shows, as itself.
  const speeds = READ_ALOUD_SPEEDS.includes(speed) ? READ_ALOUD_SPEEDS : [...READ_ALOUD_SPEEDS, speed].sort((a, b) => a - b)
  return (
    <div role="group" aria-label="Read aloud" data-read-aloud-player={state.status} data-read-aloud-speed={state.speed} className="flex min-w-0 items-center gap-0.5 text-xs">
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground mr-1 min-w-0 truncate rounded px-1 hover:underline"
        title={`Go to ${state.title}`}
        aria-label={`Go to ${state.title}, being read aloud`}
        onClick={showTab}
      >
        {state.title}
      </button>
      <button type="button" className={control} aria-label="Back a sentence" title="Back a sentence" onClick={() => readAloud.previous()}>
        <Icon path="M6 6h2v12H6zM20 6v12l-10-6z" />
      </button>
      <button type="button" className={control} aria-label={paused ? 'Resume reading' : 'Pause reading'} title={paused ? 'Resume' : 'Pause'} onClick={() => readAloud.toggle()}>
        <Icon path={paused ? 'M8 5v14l11-7z' : 'M7 5h4v14H7zM13 5h4v14h-4z'} />
      </button>
      <button type="button" className={control} aria-label="Forward a sentence" title="Forward a sentence" onClick={() => readAloud.next()}>
        <Icon path="M16 6h2v12h-2zM4 6v12l10-6z" />
      </button>
      <button type="button" className={control} aria-label="Stop reading" title="Stop" onClick={() => readAloud.stop()}>
        <Icon path="M6 6h12v12H6z" />
      </button>
      <select
        aria-label="Reading speed"
        title="Reading speed"
        className="text-muted-foreground hover:text-foreground hover:bg-background ml-0.5 shrink-0 rounded bg-transparent py-0.5 text-xs outline-none"
        value={speed}
        onChange={(event) => change({ readAloudSpeed: Number(event.target.value) })}
      >
        {speeds.map((each) => (
          <option key={each} value={each}>
            {speedLabel(each)}
          </option>
        ))}
      </select>
    </div>
  )
}
