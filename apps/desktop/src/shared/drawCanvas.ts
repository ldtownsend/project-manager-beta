// `draw_canvas` (Work Item 112): Claude drafts on a Canvas with a short list
// of elements in the shape of Excalidraw's `ExcalidrawElementSkeleton`, each
// with an `id`. Excalidraw's `convertToExcalidrawElements` turns them into the
// real elements, in the renderer (it needs the DOM to measure text). What's
// here is plain data work the main process and the renderer share: checking
// the call, placing arrows between the boxes they join, and the summary
// Claude gets back.

/** The element types `draw_canvas` takes. */
export const DRAW_TYPES = ['rectangle', 'ellipse', 'diamond', 'text', 'line', 'arrow', 'frame'] as const
export type DrawType = (typeof DRAW_TYPES)[number]

/** One element of a `draw_canvas` call: an Excalidraw skeleton with an `id`, plus any other Excalidraw field (colors, fonts…). */
export interface DrawElement {
  id: string
  type: DrawType
  x?: number
  y?: number
  width?: number
  height?: number
  /** The text of a `text` element. */
  text?: string
  /** Text inside a shape or on an arrow. */
  label?: { text: string; [field: string]: unknown }
  /** What an arrow starts and ends at, by `id`. */
  start?: { id: string }
  end?: { id: string }
  /** A frame's elements, by `id`. */
  children?: string[]
  [field: string]: unknown
}

/** What the renderer converts: the skeletons as Excalidraw takes them, and the arrows it places between their ends after. */
export interface Drawing {
  skeletons: DrawElement[]
  /** Arrows given without a position: placed from the edge of their start to the edge of their end. */
  arrowsToPlace: string[]
  /**
   * Elements on the Canvas that an arrow or frame in the call joins, as
   * skeletons with only their box, so Excalidraw can bind to them. They are
   * converted with the call, then dropped: only what the binding adds to them
   * (Work Item 113) is kept.
   */
  standIns: DrawElement[]
  /** Ids on the Canvas to delete, with their labels and the arrows bound to them. */
  remove: string[]
}

/** What `prepareDrawing` checks a call against: the Canvas as it is, and the ids the call removes from it. */
export interface DrawingOn {
  canvas?: readonly CanvasElement[]
  remove?: readonly string[]
}

/** The id a shape's or arrow's label text gets, so a later call can find it. */
export const labelId = (id: string) => `${id}-label`

const LINEAR: readonly DrawType[] = ['arrow', 'line']

/** Fields of an element on the Canvas that a call keeps when it leaves them out (Work Item 113). */
const KEPT_FIELDS = [
  'x',
  'y',
  'width',
  'height',
  'text',
  'points',
  'name',
  'angle',
  'strokeColor',
  'backgroundColor',
  'fillStyle',
  'strokeWidth',
  'strokeStyle',
  'roughness',
  'opacity',
  'roundness',
  'fontSize',
  'fontFamily',
  'textAlign',
  'verticalAlign',
  'startArrowhead',
  'endArrowhead',
  'groupIds',
  'link',
  'locked',
] as const

/** Fields of a label on the Canvas that a new label keeps. */
const KEPT_LABEL_FIELDS = ['fontSize', 'fontFamily', 'textAlign', 'verticalAlign', 'strokeColor'] as const

/**
 * Checks a `draw_canvas` call's elements and readies them for Excalidraw.
 * Throws, with a message Claude can act on, when two elements share an id,
 * an arrow or frame names an id that is neither in the call nor on the
 * Canvas, `remove` names an id that isn't on the Canvas, or an element lacks
 * what it needs.
 *
 * On a Canvas that exists (Work Item 113), an element whose id is already
 * there keeps what the call leaves out: its box, its style, its label and an
 * arrow's ends. A label keeps the id of the text already in its shape, so a
 * hand-drawn shape is relabelled, not given a second label.
 */
export function prepareDrawing(elements: readonly DrawElement[], { canvas = [], remove = [] }: DrawingOn = {}): Drawing {
  if (elements.length === 0 && remove.length === 0) throw new Error('Give at least one element to draw.')
  const onCanvas = new Map(canvas.filter((e) => !e.isDeleted).map((e) => [e.id, e]))
  const removed = new Set(remove)
  for (const id of remove) {
    if (!onCanvas.has(id)) throw new Error(`remove names "${id}", which isn’t on the Canvas.`)
  }

  const filled = elements.map((element) => fillFromCanvas(element, onCanvas))
  const byId = new Map<string, DrawElement>()
  const take = (id: string) => {
    if (byId.has(id)) throw new Error(`Two elements have the id "${id}". Give each element its own id (a label takes "<id>-label").`)
  }
  for (const element of filled) {
    take(element.id)
    if (removed.has(element.id)) throw new Error(`"${element.id}" is both drawn and removed: leave it out of one.`)
    byId.set(element.id, element)
    if (element.label?.text) {
      const label = element.label.id as string
      take(label)
      byId.set(label, { id: label, type: 'text' })
    }
  }

  const standIns = new Map<string, DrawElement>()
  /** The element an arrow or frame names: in the call, or on the Canvas (stood in for Excalidraw). */
  const joined = (owner: string, id: string, what: string): { type: string } => {
    const inCall = byId.get(id)
    if (inCall) return inCall
    const there = onCanvas.get(id)
    if (!there) throw new Error(`${what} "${owner}" ${what === 'Frame' ? 'holds' : 'ends at'} "${id}", which isn’t in this call or on the Canvas.`)
    if (removed.has(id)) throw new Error(`${what} "${owner}" ${what === 'Frame' ? 'holds' : 'ends at'} "${id}", which this call removes.`)
    if (!standIns.has(id)) standIns.set(id, standIn(there))
    return there
  }

  const arrowsToPlace: string[] = []
  const skeletons = filled.map((element): DrawElement => {
    const { id, type } = element
    if (type === 'text' && !element.text) throw new Error(`Text "${id}" needs its text.`)
    if (type === 'frame') {
      for (const child of element.children ?? []) joined(id, child, 'Frame')
      return { ...element, children: element.children ?? [] }
    }
    if (type === 'arrow') {
      for (const end of [element.start, element.end]) {
        if (!end) continue
        const other = joined(id, end.id, 'Arrow')
        if ((LINEAR as readonly string[]).includes(other.type) || other.type === 'frame') {
          throw new Error(`Arrow "${id}" ends at "${end.id}", a ${other.type}: an arrow joins shapes or text.`)
        }
      }
    }
    const placed = element.x !== undefined && element.y !== undefined
    if (!placed && type === 'arrow' && element.start && element.end) {
      arrowsToPlace.push(id)
      return { ...element, x: 0, y: 0 }
    }
    if (!placed) throw new Error(`"${id}" needs x and y${type === 'arrow' ? ', or a start and an end' : ''}.`)
    return element
  })
  return { skeletons, arrowsToPlace, standIns: [...standIns.values()], remove: [...remove] }
}

/**
 * The text Excalidraw measures when it converts a drawing, with its font
 * family where the drawing gives one (Excalidraw's default otherwise): the
 * renderer loads those fonts first, or Excalidraw sizes the text with a
 * fallback font and the Canvas font then overflows it.
 */
export function drawnText({ skeletons, standIns }: Drawing): { text: string; fontFamily?: number }[] {
  return [...skeletons, ...standIns].flatMap((e) => {
    const text = e.type === 'text' ? e : e.label
    if (!text?.text) return []
    return [typeof text.fontFamily === 'number' ? { text: text.text, fontFamily: text.fontFamily } : { text: text.text }]
  })
}

/** An element of the call, with what it leaves out taken from the same id on the Canvas, and its label named. */
function fillFromCanvas(element: DrawElement, onCanvas: ReadonlyMap<string, CanvasElement>): DrawElement {
  const there = onCanvas.get(element.id)
  const filled: Record<string, unknown> & DrawElement = { ...element }
  if (there) {
    for (const field of KEPT_FIELDS) {
      if (filled[field] === undefined && there[field] != null) (filled as Record<string, unknown>)[field] = there[field]
    }
    // A moved arrow is placed again between its ends, unless the call places it.
    if (element.type === 'arrow' && (element.x === undefined || element.y === undefined)) {
      for (const field of ['x', 'y', 'width', 'height', 'points'] as const) delete filled[field]
    }
    if (element.type === 'arrow') {
      if (!filled.start && there.startBinding) filled.start = { id: there.startBinding.elementId }
      if (!filled.end && there.endBinding) filled.end = { id: there.endBinding.elementId }
    }
  }
  const oldLabel = there && boundTextOf(there, onCanvas)
  const text = element.label?.text ?? oldLabel?.text
  if (!text) {
    delete filled.label
    return filled
  }
  const kept = Object.fromEntries(KEPT_LABEL_FIELDS.flatMap((field) => (oldLabel?.[field] != null ? [[field, oldLabel[field]]] : [])))
  filled.label = { ...kept, ...element.label, text, id: oldLabel?.id ?? labelId(element.id) }
  return filled
}

/** The text bound inside an element on the Canvas, if any. */
function boundTextOf(element: CanvasElement, onCanvas: ReadonlyMap<string, CanvasElement>): CanvasElement | undefined {
  const bound = element.boundElements?.find((b) => b.type === 'text')
  const text = bound && onCanvas.get(bound.id)
  return text?.type === 'text' && text.containerId === element.id ? text : undefined
}

/** An element on the Canvas as Excalidraw needs it to bind an arrow or frame to it: its type and box. */
function standIn(e: CanvasElement): DrawElement {
  const skeleton: DrawElement = { id: e.id, type: e.type as DrawType, x: e.x, y: e.y, width: e.width, height: e.height }
  if (e.type === 'text') skeleton.text = e.text
  return skeleton
}

/** As much of an Excalidraw element as placing arrows and the summary read. */
export interface SceneElement {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  isDeleted?: boolean
  text?: string
  name?: string | null
  containerId?: string | null
  boundElements?: readonly { id: string; type: string }[] | null
  points?: readonly (readonly [number, number])[]
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
}

/** An Excalidraw element on a Canvas, with whatever other fields it has (style, version, index…). */
export type CanvasElement = SceneElement & { [field: string]: unknown }

/** How far an arrow placed between two boxes stops short of each. */
const ARROW_GAP = 8

/**
 * Places each of `arrowIds` on the straight line between the centres of the
 * elements it joins, from the edge of one to the edge of the other. Excalidraw
 * keeps a bound arrow attached once the boxes move, but doesn't place it to
 * start with. Changes the arrows in place.
 */
export function placeArrows<E extends SceneElement>(elements: E[], arrowIds: readonly string[]): E[] {
  const byId = new Map(elements.map((e) => [e.id, e]))
  for (const id of arrowIds) {
    const arrow = byId.get(id)
    const from = arrow?.startBinding && byId.get(arrow.startBinding.elementId)
    const to = arrow?.endBinding && byId.get(arrow.endBinding.elementId)
    if (!arrow || !from || !to) continue
    const start = edgeToward(from, centre(to))
    const end = edgeToward(to, centre(from))
    Object.assign(arrow, {
      x: start[0],
      y: start[1],
      width: Math.abs(end[0] - start[0]),
      height: Math.abs(end[1] - start[1]),
      points: [
        [0, 0],
        [end[0] - start[0], end[1] - start[1]],
      ],
    })
  }
  return elements
}

const centre = (e: SceneElement): [number, number] => [e.x + e.width / 2, e.y + e.height / 2]

/** Where the line from `e`'s centre toward `target` leaves its box, plus the gap. */
function edgeToward(e: SceneElement, target: [number, number]): [number, number] {
  const [cx, cy] = centre(e)
  const dx = target[0] - cx
  const dy = target[1] - cy
  if (dx === 0 && dy === 0) return [cx, cy]
  // The smallest scale at which the line meets a side of the box.
  const sx = dx === 0 ? Infinity : (e.width / 2 + ARROW_GAP) / Math.abs(dx)
  const sy = dy === 0 ? Infinity : (e.height / 2 + ARROW_GAP) / Math.abs(dy)
  const s = Math.min(sx, sy, 1)
  return [cx + dx * s, cy + dy * s]
}

/**
 * Merges Excalidraw's conversion of a call into the Canvas (Work Item 113).
 * An element the call draws replaces the one with its id, in its place in
 * the stacking order and a version above it; new ones go on top. Ids in
 * `remove` are deleted with their labels and the arrows bound to them, and so
 * is a label the call dropped. A straight arrow left bound to a box that moved
 * is placed again between its ends. Everything else, including what the
 * person drew, is left as it was, except that bindings are made to match on
 * both ends. Deleting marks `isDeleted`, as Excalidraw does, so ⌘Z can bring
 * an element back.
 */
export function mergeIntoScene(base: readonly CanvasElement[], converted: readonly CanvasElement[], drawing: Drawing, now: Date): CanvasElement[] {
  const stamp = now.getTime()
  const bump = (old: CanvasElement, next: CanvasElement): CanvasElement => ({
    ...next,
    version: ((old.version as number | undefined) ?? 1) + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: stamp,
  })
  const standInIds = new Set(drawing.standIns.map((s) => s.id))
  const fresh = new Map(converted.filter((e) => !standInIds.has(e.id)).map((e) => [e.id, e]))
  const standIns = new Map(converted.filter((e) => standInIds.has(e.id)).map((e) => [e.id, e]))
  const drawn = new Set(drawing.skeletons.map((s) => s.id))
  const live = base.filter((e) => !e.isDeleted)

  const removed = new Set(drawing.remove)
  const bindsTo = (e: CanvasElement, ids: ReadonlySet<string>) =>
    (e.startBinding != null && ids.has(e.startBinding.elementId)) || (e.endBinding != null && ids.has(e.endBinding.elementId))
  for (const e of live) if (e.type === 'arrow' && bindsTo(e, removed)) removed.add(e.id)
  for (const e of live) {
    if (e.type !== 'text' || !e.containerId) continue
    // A removed element's label, or one the call drew its element again without.
    if (removed.has(e.containerId) || (drawn.has(e.containerId) && !fresh.has(e.id))) removed.add(e.id)
  }

  const touched = new Set<string>()
  const out = base.map((e): CanvasElement => {
    const next = fresh.get(e.id)
    if (next) {
      fresh.delete(e.id)
      touched.add(e.id)
      return bump(e, { ...next, index: e.index ?? null })
    }
    if (removed.has(e.id) && !e.isDeleted) {
      touched.add(e.id)
      return bump(e, { ...e, isDeleted: true })
    }
    return e
  })
  for (const e of fresh.values()) {
    touched.add(e.id)
    out.push({ ...e, index: null })
  }
  const change = (i: number, changes: Partial<CanvasElement>) => {
    const e = out[i]!
    out[i] = touched.has(e.id) ? { ...e, ...changes } : bump(e, { ...e, ...changes })
    touched.add(e.id)
  }

  // A frame in the call takes elements already on the Canvas.
  out.forEach((e, i) => {
    const frameId = standIns.get(e.id)?.frameId
    if (frameId && frameId !== e.frameId) change(i, { frameId })
  })

  // Straight arrows the call didn't draw, bound to a box it moved or resized.
  const before = new Map(live.map((e) => [e.id, e]))
  const after = new Map(out.map((e) => [e.id, e]))
  const moved = new Set(
    [...drawn].filter((id) => {
      const [old, now] = [before.get(id), after.get(id)]
      return old && now && (old.x !== now.x || old.y !== now.y || old.width !== now.width || old.height !== now.height)
    }),
  )
  const toPlace = out.flatMap((e, i) =>
    e.type === 'arrow' && !e.isDeleted && !drawn.has(e.id) && e.startBinding && e.endBinding && e.points?.length === 2 && bindsTo(e, moved) ? [i] : [],
  )
  for (const i of toPlace) change(i, {})
  placeArrows(
    out,
    toPlace.map((i) => out[i]!.id),
  )

  // Bindings match on both ends: a shape lists the text and arrows bound to it, and only those.
  const liveOut = new Map(out.filter((e) => !e.isDeleted).map((e) => [e.id, e]))
  out.forEach((e, i) => {
    if (e.isDeleted) return
    const current = e.boundElements ?? []
    const binds = (b: { id: string; type: string }) => {
      const other = liveOut.get(b.id)
      if (!other) return false
      return b.type === 'text' ? other.containerId === e.id : bindsTo(other, new Set([e.id]))
    }
    const kept = current.filter(binds)
    const missing = [...liveOut.values()]
      .filter((other) => !kept.some((b) => b.id === other.id))
      .flatMap((other) => {
        if (other.type === 'text' && other.containerId === e.id) return [{ id: other.id, type: 'text' }]
        if (other.type === 'arrow' && bindsTo(other, new Set([e.id]))) return [{ id: other.id, type: 'arrow' }]
        return []
      })
    if (missing.length > 0 || kept.length !== current.length) change(i, { boundElements: [...kept, ...missing] })
  })
  return out
}

/** A `draw_canvas` call as the window gets it: what to draw and what to remove (Work Item 113). */
export interface DrawCall {
  elements: DrawElement[]
  remove: string[]
  /**
   * A Mermaid flowchart to lay out (Work Item 114). The window lays it out as
   * `elements` (`readyMermaidSkeletons` in `./drawMermaid`) before drawing the call like any other.
   */
  mermaid?: string
}

/** True when a call draws and removes nothing: it only reads the Canvas. */
export const isReading = (call: DrawCall) => call.elements.length === 0 && call.remove.length === 0 && call.mermaid === undefined

/**
 * Draws a call onto the elements of a Canvas (none for a new one) and returns
 * the scene's elements after it. `convert` is Excalidraw's
 * `convertToExcalidrawElements`, which only the renderer can run. An arrow
 * Claude left unplaced is placed between its ends, then everything is
 * converted again from there, so Excalidraw binds it where it really is.
 */
export function drawOnto(
  canvas: readonly CanvasElement[],
  call: DrawCall,
  convert: (skeletons: DrawElement[]) => CanvasElement[],
  now: Date,
): CanvasElement[] {
  const drawing = prepareDrawing(call.elements, { canvas, remove: call.remove })
  const skeletons = [...drawing.skeletons, ...drawing.standIns]
  let converted = convert(skeletons)
  if (drawing.arrowsToPlace.length > 0) {
    const placed = new Map(placeArrows(converted.map((e) => ({ ...e })), drawing.arrowsToPlace).map((e) => [e.id, e]))
    converted = convert(
      skeletons.map((s) => {
        if (!drawing.arrowsToPlace.includes(s.id)) return s
        const { x, y, width, height, points } = placed.get(s.id)!
        return { ...s, x, y, width, height, points }
      }),
    )
  }
  return mergeIntoScene(canvas, converted, drawing, now)
}

/** What a `.excalidraw` file holds, as far as drawing on it needs. */
export interface SceneFile {
  elements: CanvasElement[]
  appState: Record<string, unknown>
  files: Record<string, unknown>
}

/**
 * Reads a Canvas file's text as a scene, as the Canvas tab does: an empty file
 * is an empty Canvas, and anything that isn't an Excalidraw scene throws, so
 * it's never written over.
 */
export function parseScene(text: string): SceneFile {
  if (text.trim() === '') return { elements: [], appState: {}, files: {} }
  const data = JSON.parse(text) as Partial<SceneFile> | null
  if (typeof data !== 'object' || data === null || !Array.isArray(data.elements)) throw new Error("It isn't an Excalidraw scene.")
  return { elements: data.elements, appState: data.appState ?? {}, files: data.files ?? {} }
}

/** One element in the reply to `draw_canvas`: enough to place the next element and revise this one by `id`. */
export interface SummaryElement {
  id: string
  type: string
  /** A shape's or arrow's label, or a frame's name. */
  label?: string
  /** A text element's text. */
  text?: string
  x: number
  y: number
  width: number
  height: number
  /** The ids an arrow joins. */
  start?: string
  end?: string
}

/**
 * The short summary of a scene Claude gets back, in place of its JSON: each
 * element's id, type, label or text and box, and each arrow's ends. Labels
 * show on their shape, not as elements of their own; deleted elements are left out.
 */
export function summarizeScene(elements: readonly SceneElement[]): SummaryElement[] {
  const live = elements.filter((e) => !e.isDeleted)
  const byId = new Map(live.map((e) => [e.id, e]))
  return live
    .filter((e) => !(e.type === 'text' && e.containerId && byId.has(e.containerId)))
    .map((e) => {
      const summary: SummaryElement = { id: e.id, type: e.type, x: round(e.x), y: round(e.y), width: round(e.width), height: round(e.height) }
      const boundText = e.boundElements?.find((b) => b.type === 'text')
      const label = boundText ? byId.get(boundText.id)?.text : e.type === 'frame' ? (e.name ?? undefined) : undefined
      if (label) summary.label = label
      if (e.type === 'text' && e.text !== undefined) summary.text = e.text
      if (e.startBinding) summary.start = e.startBinding.elementId
      if (e.endBinding) summary.end = e.endBinding.elementId
      return summary
    })
}

const round = (n: number) => Math.round(n)
