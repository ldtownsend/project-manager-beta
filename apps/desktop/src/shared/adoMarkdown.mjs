// How Azure DevOps stores a Markdown multiline field: its `"`, `&`, `<` and `>`
// as entities, inside code spans too. Plain JavaScript, so the Work Item helper
// that reads a field back (src/plugin/adoWorkItem.mjs) runs it with no build.

const ENTITIES = { quot: '"', amp: '&', lt: '<', gt: '>' }

/**
 * The Markdown a stored field holds. One pass, so entity text someone typed
 * (`&lt;`, stored `&amp;lt;`) stays as typed. For Markdown fields only: in an
 * HTML field the entities are the markup's own.
 */
export const decodeAdoMarkdown = (stored) => stored.replace(/&(quot|amp|lt|gt);/g, (_, name) => ENTITIES[name])

/** `&lt;` and `&gt;` alone, which builds before database version 7 left encoded in what they cached and queued. */
export const decodeAdoAngles = (text) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>')
