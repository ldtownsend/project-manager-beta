import { useEffect, useRef } from 'react'
import { openXterm } from '../../shell/xterm'

type Xterm = ReturnType<typeof openXterm>['terminal']

/**
 * A Provider's sign-in in a terminal: T3 runs the command and hands over the end of its `output`, `offset` characters
 * in all; what is typed goes back to it.
 */
export function ProviderTerminal({ output, offset }: { output: string; offset: number }) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<{ terminal: Xterm; written: number }>(null)

  useEffect(() => {
    const element = host.current
    if (!element) return
    const { terminal, fitToHost } = openXterm(element)
    view.current = { terminal, written: 0 }
    const respond = window.desktop.chatProvider.respond
    terminal.onData((data) => void respond({ type: 'terminal', data }))
    terminal.onBinary((data) => void respond({ type: 'terminal', data, binary: true }))
    terminal.onResize((size) => void respond({ type: 'terminal', data: '', size: { cols: size.cols, rows: size.rows } }))
    fitToHost()
    const observer = new ResizeObserver(fitToHost)
    observer.observe(element)
    terminal.focus()
    return () => {
      view.current = null
      observer.disconnect()
      terminal.dispose()
    }
  }, [])

  useEffect(() => {
    if (!view.current) return
    const { terminal, written } = view.current
    const more = offset - written
    if (more > 0 && more <= output.length) terminal.write(output.slice(-more))
    else if (more !== 0) {
      // Some of it was missed: what is left is shown afresh.
      terminal.reset()
      terminal.write(output)
    }
    view.current.written = offset
  }, [output, offset])

  return (
    <div role="group" aria-label="Sign-in terminal" className="h-56 bg-[#1e1e1e] p-1">
      <div ref={host} className="h-full w-full overflow-hidden" />
    </div>
  )
}
