export interface QuitSteps {
  /** Ends what the app runs. */
  close(): void
  /** Resolves, or rejects, once the last writes are done. */
  settled(): Promise<unknown>
  quit(): void
}

/** Handles `will-quit`: holds the quit until everything is closed and settled, closing it once however often quitting is asked for. */
export function onWillQuit({ close, settled, quit }: QuitSteps): (event: { preventDefault(): void }) => void {
  let state: 'running' | 'settling' | 'settled' = 'running'
  return (event) => {
    if (state === 'settled') return
    event.preventDefault()
    if (state === 'settling') return
    state = 'settling'
    close()
    void Promise.allSettled([settled()]).then(() => {
      state = 'settled'
      // Not from a microtask: with nothing left to write, settled() resolves before
      // Electron has finished handling this preventDefault, and a quit() asked for
      // then is ignored, leaving the app open with no windows.
      setImmediate(quit)
    })
  }
}
