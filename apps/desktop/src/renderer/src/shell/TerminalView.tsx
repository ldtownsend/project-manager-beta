import type { Terminal } from '@xterm/xterm'
import type { IDockviewPanelProps } from 'dockview-react'
import { useEffect, useRef } from 'react'
import { useFocusWhenActive } from './focusWhenActive'
import type { PanelParams } from './items'
import { openXterm } from './xterm'

/**
 * A Terminal tab: xterm.js showing the user's login shell, which runs in a pty
 * in the main process (Work Item 242). dockview keeps the tab mounted while it's hidden or
 * moved (`defaultRenderer: 'always'`), so one xterm instance holds the
 * scrollback for the tab's whole life; closing the tab ends the process.
 */
export function TerminalView({ api, params }: IDockviewPanelProps<PanelParams>) {
  const id = params.item?.kind === 'terminal' ? params.item.id : undefined
  // The folder the shell starts in: a Repo, or the Workspace root (Work Item 61). It is fixed for the tab's life.
  const cwd = params.item?.kind === 'terminal' ? (params.item.cwd ?? '') : ''
  const hostRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  // The prompt has focus whenever this tab is the active one, so typing reaches the shell without a click (Work Item 184).
  useFocusWhenActive(api, () => terminalRef.current?.textarea)

  useEffect(() => {
    const host = hostRef.current
    const frame = frameRef.current
    if (!id || !host || !frame) return
    // Fit to the tab whenever its box changes: hides, moves, splits and window resizes all land here (#15).
    const { terminal, fitToHost: fitToTab } = openXterm(host)

    const showSize = () => {
      frame.dataset.cols = String(terminal.cols)
      frame.dataset.rows = String(terminal.rows)
    }
    fitToTab()
    showSize()

    const output = window.desktop.on('terminal.data', (event) => {
      if (event.id === id) terminal.write(event.data)
    })
    const exit = window.desktop.on('terminal.exit', (event) => {
      if (event.id !== id) return
      // The shell has ended: say so, and take no more input. Nothing restarts it; a new Terminal starts another.
      terminal.write(`\r\n\x1b[2m[Session ended: the shell exited with code ${event.exitCode}]\x1b[0m\r\n`)
      terminal.options.disableStdin = true
      terminal.options.cursorBlink = false
      frame.dataset.ended = 'true'
    })
    const input = terminal.onData((data) => void window.desktop.terminal.write(id, data))
    const resized = terminal.onResize(({ cols, rows }) => {
      showSize()
      void window.desktop.terminal.resize(id, { cols, rows })
    })
    const observer = new ResizeObserver(fitToTab)
    observer.observe(host)

    let ended = false
    void window.desktop.terminal.spawn(id, { cols: terminal.cols, rows: terminal.rows }, cwd).catch(
      (error: unknown) => {
        if (!ended) terminal.write(`\x1b[31m${error instanceof Error ? error.message : String(error)}\x1b[0m\r\n`)
      },
    )

    terminalRef.current = terminal
    return () => {
      ended = true
      terminalRef.current = null
      observer.disconnect()
      resized.dispose()
      input.dispose()
      exit()
      output()
      void window.desktop.terminal.kill(id)
      terminal.dispose()
    }
  }, [id, cwd, api])

  return (
    <div ref={frameRef} role="group" aria-label={api.title} className="relative h-full bg-[#1e1e1e] p-1">
      <div ref={hostRef} className="h-full w-full overflow-hidden" />
    </div>
  )
}
