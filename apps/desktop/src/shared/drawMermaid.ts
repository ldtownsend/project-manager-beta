// `draw_canvas` with `mermaid` (Work Item 114): a Mermaid flowchart that
// `@excalidraw/mermaid-to-excalidraw` lays out in the renderer. Kept apart
// from `./drawCanvas` so the renderer loads it only with the lazy layout
// module, not at startup (#89).

import { labelId, type DrawElement } from './drawCanvas'

/** A flowchart as `draw_canvas` takes one, for the message that refuses anything else. */
const FLOWCHART_EXAMPLE = 'flowchart LR; A[Start] --> B[End]'

/**
 * Checks that a Mermaid definition is a flowchart (Work Item 114). Only a
 * flowchart becomes shapes Claude can revise by id, so anything else is
 * refused with the syntax to use instead.
 */
export function checkMermaid(mermaid: string): void {
  if (!/^(flowchart|graph)\b/.test(mermaidHeader(mermaid))) {
    throw new Error(
      `draw_canvas draws only flowcharts from Mermaid. Start it with "flowchart" and a direction (LR, TD…), as in "${FLOWCHART_EXAMPLE}", or draw other diagrams with elements.`,
    )
  }
}

/** The first line of a Mermaid definition that says what diagram it is: past front matter, directives, comments and blank lines. */
function mermaidHeader(mermaid: string): string {
  const body = mermaid.trimStart().replace(/^---\r?\n[\s\S]*?\r?\n---\s*(\r?\n|$)/, '')
  return (
    body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line !== '' && !line.startsWith('%%')) ?? ''
  )
}

/**
 * Readies the element skeletons `@excalidraw/mermaid-to-excalidraw` lays out
 * as a call's `elements`. The Mermaid node ids stay the element ids, so a
 * later call revises a node by its id, and an edge keeps the package's
 * `<start>_<end>`. An element without an id (a double circle's inner circle)
 * gets `<type>-<n>`, and one whose id is taken (a second edge between the same
 * nodes) gets `-2`, `-3`…; neither takes an id a label will have.
 */
export function readyMermaidSkeletons(skeletons: readonly Record<string, unknown>[]): DrawElement[] {
  const given = skeletons.map((skeleton, index) =>
    typeof skeleton.id === 'string' && skeleton.id !== '' ? skeleton.id : `${String(skeleton.type)}-${index + 1}`,
  )
  const taken = new Set<string>()
  return skeletons.map((skeleton, index) => {
    let id = given[index]!
    for (let n = 2; taken.has(id) || taken.has(labelId(id)); n++) id = `${given[index]}-${n}`
    taken.add(id)
    if ((skeleton.label as { text?: string } | undefined)?.text) taken.add(labelId(id))
    return { ...skeleton, id } as DrawElement
  })
}
