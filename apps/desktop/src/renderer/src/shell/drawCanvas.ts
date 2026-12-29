import { useEffect } from 'react'
import type { DrawResult } from '../../../shared/api'
import { isReading, type DrawCall } from '../../../shared/drawCanvas'
import { liveCanvas } from '../canvases/liveCanvases'

/**
 * Draws Claude's `draw_canvas` calls (Work Items 112, 113, 114) for this window:
 * in the live scene of a Tab the Canvas is open in, which saves it itself, or
 * else on the file's text, which main writes.
 */
export function useDrawCanvas() {
  useEffect(
    () =>
      window.desktop.on('canvas.draw', ({ requestId, path, call, text }) => {
        const answer = (result: DrawResult) => void window.desktop.canvases.drawn(requestId, result)
        const failed = (error: unknown) => answer({ error: error instanceof Error ? error.message : String(error) })
        const draw = (call: DrawCall) => {
          const tab = liveCanvas(path)
          if (tab) return void tab(call).then(answer, failed)
          // Reading a closed Canvas needs no Excalidraw.
          if (isReading(call) && text !== undefined) return answer({ text })
          void import('../canvases/drawScene')
            .then(({ drawScene }) => drawScene(call, text))
            .then((text) => answer({ text }), failed)
        }
        const { mermaid } = call
        if (mermaid === undefined) return draw(call)
        // A flowchart is laid out as elements first (Work Item 114), then drawn like any call.
        void import('../canvases/layOutMermaid')
          .then(({ layOutMermaid }) => layOutMermaid({ ...call, mermaid }))
          .then(draw, failed)
      }),
    [],
  )
}
