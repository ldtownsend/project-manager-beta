import type { Node } from "@tiptap/pm/model";

/**
 * One thing Read aloud says, and the part of the document it stands for
 * (Work Item 148). `from` and `to` are document positions: a sentence's own
 * text, or with `block` the whole node, as for a code block.
 */
export type ReadAloudSegment = {
	/** What is spoken. */
	text: string;
	from: number;
	to: number;
	/** The segment is a whole node (a code block, a table, an image), highlighted as one. */
	block: boolean;
	/** A heading: read as a short line, with a pause after it. */
	heading: boolean;
	/**
	 * Where a long sentence may be cut in two so its first words are spoken
	 * sooner: the cut's index in `text` and its position in the document.
	 */
	cut?: { index: number; pos: number };
};

export const CODE_BLOCK_MARKER = "Code block, skipped.";
export const TABLE_MARKER = "Table, skipped.";

/** A sentence this long or longer may be cut at its first clause break when it opens a read. */
const LONG_SENTENCE = 80;
/** A first chunk shorter than this isn't worth a request of its own. */
const SHORTEST_CHUNK = 12;

/**
 * Words that end in a full stop without ending the sentence. Lowercase, without
 * the stop. A single capital letter (an initial) counts too.
 */
const ABBREVIATIONS = new Set([
	"dr",
	"mr",
	"mrs",
	"ms",
	"prof",
	"sr",
	"jr",
	"st",
	"vs",
	"etc",
	"e.g",
	"i.e",
	"a.m",
	"p.m",
	"fig",
	"approx",
	"inc",
	"ltd",
]);

const SPEAKABLE = /[\p{L}\p{N}]/u;

/**
 * Where the sentences of `text` start and end (`end` exclusive), with the
 * space around each left out. A sentence ends at `.`, `!` or `?` (and any
 * closing quote or bracket) when what follows starts like a sentence: a
 * capital, a digit or an opening quote. So "2 p.m. dentist" and "1.5x" stay
 * whole, as do "Dr. Alvarez" and initials. A line break always ends one.
 * Pieces with nothing to say (no letter or digit) are dropped.
 */
export function splitSentences(text: string): { start: number; end: number }[] {
	const pieces: { start: number; end: number }[] = [];
	let start = 0;
	const close = (end: number) => {
		let from = start;
		let to = end;
		while (from < to && /\s/.test(text[from]!)) from++;
		while (to > from && /\s/.test(text[to - 1]!)) to--;
		if (to > from && SPEAKABLE.test(text.slice(from, to)))
			pieces.push({ start: from, end: to });
		start = end;
	};
	const ender = /\n+|[.!?]+["'”’)\]]*(?=\s)/g;
	for (let match = ender.exec(text); match; match = ender.exec(text)) {
		const end = match.index + match[0].length;
		if (match[0].startsWith("\n")) {
			close(end);
			continue;
		}
		const next = /^\s+(\S)/.exec(text.slice(end))?.[1];
		// Nothing after it: the text's end closes the sentence below.
		if (!next) continue;
		if (!/[\p{Lu}\p{N}"'“‘([]/u.test(next)) continue;
		if (match[0].startsWith(".") && endsInAbbreviation(text.slice(start, match.index))) continue;
		close(end);
	}
	close(text.length);
	return pieces;
}

function endsInAbbreviation(before: string): boolean {
	const word = /([\p{L}.]+)$/u.exec(before)?.[1];
	if (!word) return false;
	if (/^\p{Lu}$/u.test(word)) return true;
	return ABBREVIATIONS.has(word.toLowerCase());
}

/** The index in a long sentence where its first clause ends (after a comma, semicolon, colon or dash and its space), or -1. */
export function firstClauseBreak(sentence: string): number {
	if (sentence.length < LONG_SENTENCE) return -1;
	const breaker = /[,;:]\s+|\s+[—–-]\s+/g;
	for (let match = breaker.exec(sentence); match; match = breaker.exec(sentence)) {
		const index = match.index + match[0].length;
		if (index < SHORTEST_CHUNK) continue;
		if (sentence.length - index < SHORTEST_CHUNK) return -1;
		return index;
	}
	return -1;
}

/**
 * The segments with the first one cut at its first clause break, when it is a
 * long sentence: the opening words of a read are then asked for alone, and
 * heard sooner. Every other segment is left whole.
 */
export function cutFirstChunk(segments: ReadAloudSegment[]): ReadAloudSegment[] {
	const [first, ...rest] = segments;
	if (!first?.cut) return segments;
	const { index, pos } = first.cut;
	const { cut: _cut, ...whole } = first;
	return [
		{ ...whole, text: first.text.slice(0, index).trimEnd(), to: pos },
		{ ...whole, text: first.text.slice(index), from: pos },
		...rest,
	];
}

/** A heading or an image's alt text as a line of its own: it ends in a stop, so the voice lets it fall. */
function asLine(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	return /[.!?:]$/.test(line) ? line : `${line}.`;
}

/** A textblock's text, with the document position of each of its characters. */
function textOf(node: Node, pos: number): { text: string; positions: number[] } {
	let text = "";
	const positions: number[] = [];
	node.forEach((child, offset) => {
		const at = pos + 1 + offset;
		if (child.isText) {
			const value = child.text ?? "";
			for (let i = 0; i < value.length; i++) positions.push(at + i);
			text += value;
		} else if (child.type.name === "hardBreak") {
			positions.push(at);
			text += "\n";
		} else if (child.type.name === "image") {
			const alt = typeof child.attrs.alt === "string" ? child.attrs.alt.trim() : "";
			if (!alt) return;
			for (let i = 0; i < alt.length + 2; i++) positions.push(at);
			text += ` ${alt} `;
		}
	});
	return { text, positions };
}

/**
 * What Read aloud says for a document, in order, by Work Item 148's rules: the
 * rendered text, never the Markdown.
 *
 * - A heading is one short line.
 * - Paragraphs and list items are read a sentence at a time; a list's bullets
 *   and numbers aren't read.
 * - A code block is a short marker, and so is a table; neither is read.
 * - Inline code is read as written. A link is its text, since its address is
 *   a mark and not text.
 * - An image is its alt text, or nothing when it has none.
 * - Rules, embeds and empty lines are skipped.
 *
 * Frontmatter is never in the document, so it is never read.
 */
export function readAloudSegments(doc: Node): ReadAloudSegment[] {
	const segments: ReadAloudSegment[] = [];
	doc.descendants((node, pos) => {
		const whole = (text: string) =>
			segments.push({ text, from: pos, to: pos + node.nodeSize, block: true, heading: false });
		switch (node.type.name) {
			case "codeBlock":
				whole(CODE_BLOCK_MARKER);
				return false;
			case "table":
				whole(TABLE_MARKER);
				return false;
			case "image": {
				const alt = typeof node.attrs.alt === "string" ? node.attrs.alt.trim() : "";
				if (SPEAKABLE.test(alt)) whole(asLine(alt));
				return false;
			}
			case "embed":
			case "horizontalRule":
				return false;
		}
		if (!node.isTextblock) return true;

		const { text, positions } = textOf(node, pos);
		const end = pos + node.nodeSize - 1;
		const posAt = (index: number) => positions[index] ?? end;

		if (node.type.name === "heading") {
			if (SPEAKABLE.test(text))
				segments.push({ text: asLine(text), from: pos + 1, to: end, block: false, heading: true });
			return false;
		}
		for (const { start, end: stop } of splitSentences(text)) {
			const sentence = text.slice(start, stop);
			const cut = firstClauseBreak(sentence);
			segments.push({
				text: sentence.replace(/\s+/g, " "),
				from: posAt(start),
				to: posAt(stop - 1) + 1,
				block: false,
				heading: false,
				// The cut is only kept when squeezing the sentence's spaces moved nothing before it.
				...(cut !== -1 && !/\s{2,}|\n/.test(sentence.slice(0, cut)) ? { cut: { index: cut, pos: posAt(start + cut) } } : {}),
			});
		}
		return false;
	});
	return segments;
}

/**
 * The segment a read from the caret starts with (Work Item 149): the one
 * holding `pos`, or the next one after it when the caret is between two, as
 * on an empty line. -1 when nothing follows the caret.
 */
export function segmentAt(segments: readonly ReadAloudSegment[], pos: number): number {
	return segments.findIndex((segment) => pos <= segment.to);
}

/**
 * What Read aloud says for a selection, `from` to `to` (Work Item 149): only
 * the selected text, and all of it. Nothing is skipped here: a code block is
 * read line by line and a table cell by cell, since the reader chose them.
 * Otherwise as `readAloudSegments`: a sentence at a time, each with its place
 * in the document; a selected image is its alt text.
 */
export function selectionSegments(doc: Node, from: number, to: number): ReadAloudSegment[] {
	const segments: ReadAloudSegment[] = [];
	if (to <= from) return segments;
	doc.nodesBetween(from, to, (node, pos) => {
		if (node.type.name === "image" && !node.isInline) {
			const alt = typeof node.attrs.alt === "string" ? node.attrs.alt.trim() : "";
			if (SPEAKABLE.test(alt))
				segments.push({ text: asLine(alt), from: pos, to: pos + node.nodeSize, block: true, heading: false });
			return false;
		}
		if (!node.isTextblock) return true;

		const whole = textOf(node, pos);
		// The part of the block inside the selection.
		const first = whole.positions.findIndex((at) => at >= from);
		let last = whole.positions.length;
		while (last > 0 && whole.positions[last - 1]! >= to) last--;
		if (first === -1 || last <= first) return false;
		const text = whole.text.slice(first, last);
		const posAt = (index: number) => whole.positions[first + index]!;

		const heading = node.type.name === "heading";
		for (const { start, end: stop } of splitSentences(text)) {
			const sentence = text.slice(start, stop).replace(/\s+/g, " ");
			segments.push({
				text: heading ? asLine(sentence) : sentence,
				from: posAt(start),
				to: posAt(stop - 1) + 1,
				block: false,
				heading,
			});
		}
		return false;
	});
	return segments;
}
