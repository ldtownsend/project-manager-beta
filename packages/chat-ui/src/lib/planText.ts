const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

/** A plan's Markdown as a card shows it: its opening heading as the title, and the rest. */
export function planParts(markdown: string): { title: string | null; body: string } {
  const text = markdown.replace(/^\uFEFF/, "").trim();
  const [first = "", ...rest] = text.split(/\r\n?|\n/);
  const title = HEADING.exec(first)?.[1]?.replace(/[*_`]/g, "").trim();
  return title ? { title, body: rest.join("\n").trim() } : { title: null, body: text };
}
