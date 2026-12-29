import { parseMermaidToExcalidraw } from '@excalidraw/mermaid-to-excalidraw'
import type { DrawCall } from '../../../shared/drawCanvas'
import { readyMermaidSkeletons } from '../../../shared/drawMermaid'

// Claude's `draw_canvas` with `mermaid` (Work Item 114). Loaded on the first
// call that has one, so the package and Mermaid with it stay out of the
// startup bundle (#89) and out of the Canvas tab's chunk.

/**
 * Lays a call's Mermaid flowchart out as its `elements`, keeping the node
 * ids, so the call is then drawn like any other: on a new Canvas, or by id
 * onto one that exists.
 */
export async function layOutMermaid({ mermaid, remove }: DrawCall & { mermaid: string }): Promise<DrawCall> {
  const { elements } = await parseMermaidToExcalidraw(mermaid)
  return { elements: readyMermaidSkeletons(elements as unknown as Record<string, unknown>[]), remove }
}
