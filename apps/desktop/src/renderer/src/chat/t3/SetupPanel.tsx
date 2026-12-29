import { ComposerSurface } from '@pm/chat-ui/chat/ComposerSurface'
import { Button } from '@pm/chat-ui/ui/button'
import type { DockviewPanelApi } from 'dockview-react'
import { Unplug } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { MINIMUM_T3_VERSION, type T3Status } from '../../../../shared/t3'
import { useFocusWhenActive } from '../../shell/focusWhenActive'

/** Where the user or IT gets T3 Code, new or newer (ADR 0015). The app only links to it. */
const T3_DOWNLOAD_URL = 'https://t3.codes/download'

/** A status that leaves the Chat nothing to run on. */
export type SetupProblem = Exclude<T3Status, { status: 'idle' | 'connecting' | 'connected' }>

/**
 * What keeps a Chat on T3 from running, from the connection's own status (Work Item 266), which it asks for
 * as the Chat opens. A problem stands until T3 is connected: a check that finds nothing changes nothing on screen.
 */
export function useT3Setup() {
  const [status, setStatus] = useState<T3Status>({ status: 'idle' })
  const [problem, setProblem] = useState<SetupProblem>()
  // The connection reports every step it takes; what the call itself resolves with is the last of them.
  const check = useCallback(() => void window.desktop.t3.connect().catch(() => {}), [])

  useEffect(() => {
    const stop = window.desktop.on('t3.status', (next) => {
      setStatus(next)
      if (next.status === 'connected') setProblem(undefined)
      else if (next.status !== 'idle' && next.status !== 'connecting') setProblem(next)
    })
    check()
    return stop
  }, [check])

  return { problem, checking: status.status === 'connecting', check }
}

/** In place of the composer while there is no usable T3: what is wrong, how to put it right, and Check again. */
export function SetupPanel({ api, problem, checking, onCheck }: { api: DockviewPanelApi; problem: SetupProblem; checking: boolean; onCheck: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useFocusWhenActive(api, () => button.current)
  const { title, detail, link } = problemText(problem)

  return (
    <div className="px-4 pb-4">
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div role="group" aria-label="Set up the Chat" className="relative z-10 flex min-w-0 flex-col gap-2 p-3 text-xs">
            <div role="alert" className="flex min-w-0 items-start gap-2">
              <Unplug aria-hidden className="text-warning mt-0.5 size-4 shrink-0" />
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-foreground text-sm font-medium">{title}</p>
                <p className="text-muted-foreground wrap-anywhere select-text">{detail}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* Kept focusable while it checks, so the keyboard doesn't lose its place. */}
              <Button ref={button} size="sm" variant="outline" aria-disabled={checking || undefined} onClick={() => !checking && onCheck()}>
                {checking ? 'Checking…' : 'Check again'}
              </Button>
              {/* The window sends http(s) links to the system browser. */}
              {link && (
                <Button size="sm" render={<a href={T3_DOWNLOAD_URL} target="_blank" rel="noreferrer" />}>
                  {link}
                </Button>
              )}
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  )
}

function problemText(problem: SetupProblem): { title: string; detail: string; link?: string } {
  switch (problem.status) {
    case 'no-t3':
      return { title: 'The Chat needs T3 Code, which isn’t installed on this computer.', detail: 'Install it and open it once, then check again.', link: 'Download T3 Code' }
    case 'too-old':
      return { title: `T3 Code ${problem.version} is too old for the Chat.`, detail: `The Chat needs ${MINIMUM_T3_VERSION} or newer. Update it, then check again.`, link: 'Update T3' }
    case 'command-off':
      return { title: 'T3 Code is installed, but its t3 command is off.', detail: 'In T3 Code, open Settings › About and turn on “t3 command”, then check again.' }
    case 'protocol-changed':
      return { title: `The Chat can’t use T3 Code ${problem.version}.`, detail: 'The two don’t speak the same version of T3’s protocol.' }
    case 'failed':
      return { title: 'The Chat couldn’t connect to T3 Code.', detail: problem.reason }
  }
}
