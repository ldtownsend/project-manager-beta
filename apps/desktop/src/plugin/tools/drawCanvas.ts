import { z } from 'zod'
import { APP_TOOLS } from '../../shared/appPlugin'
import { DRAW_TYPES } from '../../shared/drawCanvas'
import { notInApp, type AppToolDefinition } from './appTool'

/** What `draw_canvas` says outside the app, where there is no window to draw in. */
export const DRAW_CANVAS_NOT_RUNNING =
  'Project Manager isn’t running this session, so there is no window to draw the Canvas in. Describe the drawing to the user instead.'

const end = z.object({ id: z.string().min(1).describe('The id of a shape or text in this call.') })

/** One element: Excalidraw's `ExcalidrawElementSkeleton`, with an `id` required. Other Excalidraw fields pass through. */
const element = z.looseObject({
  id: z.string().min(1).describe('Your id for the element; a later call names it by this id. A label gets "<id>-label".'),
  type: z.enum(DRAW_TYPES),
  x: z.number().optional().describe('Left edge. Needed by all but a frame and an arrow with start and end.'),
  y: z.number().optional().describe('Top edge.'),
  width: z.number().optional(),
  height: z.number().optional(),
  text: z.string().optional().describe('A text element’s text; "\\n" breaks lines.'),
  label: z
    .looseObject({ text: z.string() })
    .optional()
    .describe('Text centred inside a rectangle, ellipse or diamond (or on an arrow); it wraps to the shape’s width.'),
  start: end.optional().describe('An arrow’s start, bound to that element.'),
  end: end.optional().describe('An arrow’s end, bound to that element.'),
  children: z.array(z.string()).optional().describe('A frame’s elements, by id; the frame is sized around them unless given a box.'),
  name: z.string().optional().describe('A frame’s title.'),
})

/** `draw_canvas`'s input, the same in the Chat's in-process server and the plugin's. */
export const drawCanvasInput = {
  path: z.string().min(1).describe('The Canvas: a path in the Workspace ending in .excalidraw, such as `plans/Login flow.excalidraw`. A new path makes a new Canvas.'),
  elements: z
    .array(element)
    .optional()
    .describe('What to draw, in Excalidraw’s element skeleton shape. On a Canvas that exists, an id already there replaces that element; fields you leave out keep their value there.'),
  remove: z.array(z.string()).optional().describe('Ids on the Canvas to delete, with their labels and the arrows bound to them.'),
  mermaid: z
    .string()
    .optional()
    .describe('A Mermaid flowchart to lay out and draw in place of elements, such as "flowchart LR; A[Grill] --> B[Spec]". Node ids become element ids.'),
  open: z.boolean().optional().describe('Open the Canvas in a tab: true by default when the call changes it; a call that only reads opens it only with open: true.'),
}

export const DRAW_CANVAS_DESCRIPTION =
  'Draw on an Excalidraw Canvas (.excalidraw) in the Project Manager Workspace from a short list of elements, and open it in a tab: a new path makes a new Canvas. ' +
  'Use it to sketch a diagram, flow or screen rather than writing Excalidraw JSON by hand. ' +
  'Each element is Excalidraw’s ExcalidrawElementSkeleton with an `id` of your choosing: ' +
  '`rectangle`, `ellipse`, `diamond` with x, y, width, height and an optional `label: {text}` centred inside; ' +
  '`text` with x, y and `text`; `line` with x, y and `points` ([[0,0],[dx,dy]…]); ' +
  '`arrow` with `start: {id}` and `end: {id}` naming shapes or text in the call or on the Canvas (it is bound to both, and placed between them unless you give x, y and `points`); ' +
  '`frame` with `children` (ids) and an optional `name`. ' +
  'Optional Excalidraw fields pass through, such as strokeColor, backgroundColor ("#a5d8ff"), fillStyle ("solid"), strokeStyle ("dashed"), fontSize (20) and roundness ({type: 3}). ' +
  'Coordinates are pixels, y grows downward; leave about 80px between boxes. ' +
  'Instead of placing every box, give `mermaid`, a Mermaid flowchart ("flowchart LR; A[Grill] --> B[Spec] --> C[Tickets]"), and it is laid out for you: ' +
  'each node becomes a shape whose id is its node id (A, B…), with its label as "<id>-label", and each edge an arrow with the id "<start>_<end>" (a second edge between the same nodes gets "-2"). ' +
  'Only flowcharts (`flowchart` or `graph`) are taken; give `mermaid` or `elements`, not both. ' +
  'On a Canvas that exists, the call (elements or mermaid) changes only what it names and leaves the rest, including what the user drew by hand: an element whose id is already there is replaced (fields you leave out, such as its box or label, are kept, and arrows bound to it stay bound; `label: {text: ""}` drops a label), a new id is added, and `remove` deletes ids with their labels and the arrows bound to them. ' +
  'Call it with only `path` to read a Canvas before revising it: nothing changes, no tab opens unless you give `open: true`, and the reply lists what is there, including the user’s elements and their ids. ' +
  'If the Canvas is open in a tab, the change is made there as one step the user can undo. ' +
  'So to revise a flowchart you drew, call again with elements naming its node ids, such as {id: "B", type: "rectangle", label: {text: "Plan"}} to relabel B, or the whole flowchart again with mermaid. ' +
  'It fails without writing if the path is outside the Workspace or doesn’t end in .excalidraw, if the file isn’t an Excalidraw scene, if `mermaid` isn’t a flowchart, if two elements share an id, if an arrow names an id that is neither in the call nor on the Canvas, or if `remove` names an id not on the Canvas. ' +
  'Returns {"path", "opened", "elements": [{id, type, label or text, x, y, width, height, and an arrow’s start and end}]}.'

/** `draw_canvas` as the plugin's own server offers it, outside the app: it says the app isn't running. */
export const drawCanvasTool: AppToolDefinition<typeof drawCanvasInput> = {
  name: APP_TOOLS.drawCanvas,
  description: DRAW_CANVAS_DESCRIPTION,
  input: drawCanvasInput,
  run: notInApp(DRAW_CANVAS_NOT_RUNNING),
}
