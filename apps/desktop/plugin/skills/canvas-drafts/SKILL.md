---
name: canvas-drafts
description: How to draft a diagram, flowchart, sketch or screen on an Excalidraw Canvas with the app's draw_canvas tool, and revise one the user has edited. Use when asked to draw, sketch, diagram or mock up anything on a Canvas or whiteboard, or to change a Canvas.
---

# Drafting on a Canvas

A Canvas is an Excalidraw file (`.excalidraw`) in this Workspace. Draw on one with
the app's `draw_canvas` tool: you give it short element skeletons or a Mermaid
flowchart, Excalidraw builds the real elements with their labels and arrow bindings,
and the Canvas opens in a tab. Its description lists the element types and fields.

`draw_canvas` is the only way you change a `.excalidraw` file. Write or Edit would
replace the whole scene: labels come loose, arrows detach and the user's own edits
are lost.

## Drawing a new Canvas

1. **Pick the path.** The name the user gave, in the folder they named, else the
   Workspace root: "a canvas called workflow" is `workflow.excalidraw`.
2. **Pick the input.**
   - Anything flow-shaped (steps, a pipeline, a process, decisions, a lifecycle):
     give `mermaid`, a flowchart, and the tool lays it out.
   - Anything else (a screen, a layout, boxes whose position means something): give
     `elements` and place them yourself.
3. **Name every id for what it is:** `grill`, `spec`, `login-button`, `grill_spec`
   for an arrow. In Mermaid the node ids become the element ids, so write
   `grill[Grill] --> spec[Spec]`, not `A[Grill] --> B[Spec]`. Named ids are what you
   revise by later.
4. **Lay `elements` out on a 20px grid:** every x, y, width and height a multiple
   of 20.
   - Boxes at least 160 × 80, with 80px between them.
   - Text at fontSize 20; a title at 28 or 36.
   - Labels of one to four words. Longer detail goes in a text element beside the
     shape.
   - A screen is a `frame` with a `name`, its parts inside it: rectangles with
     labels for inputs and buttons, text for headings.
5. **Draw it** in one call.

Done when the call returns without an error and its reply lists the elements you
meant. Tell the user the Canvas's path.

## Revising a Canvas

1. **Read it first** whenever the user may have touched it since you last drew it:
   call `draw_canvas` with only `path`. The reply lists every element with its id
   and box, yours and the user's.
2. **Change only what the request names**, by id: an element with an id already
   there replaces it and keeps the fields you leave out; `remove` deletes ids. Place
   new elements against the boxes in the reply, on the same 20px grid. For a
   flowchart you drew from Mermaid, send its changed nodes by id, or the whole
   flowchart again with the same node ids.
3. Elements with ids you didn't give are the user's. Leave them as they are unless
   the user asks you to change them.

Done when the reply shows the change and every element you didn't name is as it
was.

## Outside the app

If `draw_canvas` answers that the app isn't running, describe the drawing to the
user in words.
