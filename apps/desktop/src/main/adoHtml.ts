import { fromHtml } from 'hast-util-from-html'
import { toMdast } from 'hast-util-to-mdast'
import type { Nodes } from 'mdast'
import { gfmToMarkdown } from 'mdast-util-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'

/**
 * A multiline field Azure DevOps holds as HTML, as Markdown for the Work
 * Item's tab, which would otherwise show its tags as text. The field stays
 * HTML in Azure DevOps until it's edited here: a save compares the sections
 * with this same text, so an untouched one is never sent. The Markdown is
 * written as the editor writes it, so a save of the tab gives it back
 * unchanged (tests/unit/adoHtml.test.ts).
 */
export function adoHtmlToMarkdown(html: string): string {
  if (!html.trim()) return ''
  const tree = toMdast(fromHtml(html, { fragment: true })) as Nodes
  // A `#` or `##` heading would end the section it's in.
  demoteHeadings(tree)
  const markdown = toMarkdown(tree, {
    extensions: [gfmToMarkdown({ tablePipeAlign: false })],
    bullet: '-',
    emphasis: '*',
    strong: '*',
    fence: '`',
    fences: true,
    rule: '-',
    listItemIndent: 'one',
    handlers: { break: () => '  \n' },
  })
  // A table as the editor writes it: its delimiter row `|---|---|`, an empty cell `|  |`.
  return markdown
    .replace(/^\|(?: -+ \|)+$/gm, (row) => `|${Array(row.split('|').length - 2).fill('---').join('|')}|`)
    .replace(/^\|.*\|$/gm, (row) => row.replace(/\| (?=\|)/g, '|  '))
    .trim()
}

function demoteHeadings(node: Nodes) {
  if (node.type === 'heading' && node.depth < 3) node.depth = 3
  if ('children' in node) for (const child of node.children) demoteHeadings(child)
}
