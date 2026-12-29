import {
	markdownToTiptapDoc,
	resetEditorHistory,
	tiptapDocToMarkdown,
} from "@pm/editor";
import type { Editor, JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { diffArrays } from "diff";
import { highlightToolEdits } from "./ToolEditHighlight";

/** Programmatic updates are separate undo events; disk reloads retain their existing history policy. */
export function replaceEditorContent(
	editor: Editor,
	content: JSONContent,
	undoable: boolean,
	preserveHistory: boolean,
	update?: (transaction: Transaction) => void,
) {
	if (undoable) editor.view.dispatch(closeHistory(editor.state.tr));
	const next = editor.schema.nodeFromJSON(content);
	editor
		.chain()
		.setMeta("addToHistory", undoable)
		.setMeta("preventUpdate", true)
		.command(({ tr }) => {
			replaceChangedBlocks(tr, next);
			update?.(tr);
			if (undoable) highlightToolEdits(tr);
			return true;
		})
		.run();
	if (undoable) editor.view.dispatch(closeHistory(editor.state.tr));
	else if (!preserveHistory) resetEditorHistory(editor);
}

/**
 * Turns the document into `next` by replacing only what differs: blocks are
 * matched first, then each changed run is narrowed to its first and last
 * differing positions. The cursor and selection map through untouched text,
 * so an outside change elsewhere in the note leaves them where they were.
 *
 * Blocks that read back from Markdown the same count as the same: Markdown
 * doesn't keep everything the editor holds (a paragraph's trailing space,
 * just typed), so a block that went to Markdown and back unchanged would
 * otherwise be replaced, losing the space and throwing the cursor into the
 * changed lines.
 */
function replaceChangedBlocks(tr: Transaction, next: Node) {
	const before = tr.doc;
	const blocksA = childrenOf(before);
	const blocksB = childrenOf(next);
	const parts = diffArrays(blocksA, blocksB, {
		comparator: (a, b) => a.eq(b) || readBack(a) === readBack(b),
	});

	const hunks: { fromA: number; toA: number; fromB: number; toB: number }[] =
		[];
	let posA = 0;
	let posB = 0;
	let indexA = 0;
	let indexB = 0;
	const sizeOf = (blocks: Node[], from: number, count: number) =>
		blocks
			.slice(from, from + count)
			.reduce((sum, node) => sum + node.nodeSize, 0);
	let open: (typeof hunks)[number] | null = null;
	for (const part of parts) {
		const count = part.value.length;
		// Blocks that match by Markdown may differ in size, so each side counts its own.
		if (!part.added && !part.removed) {
			open = null;
			posA += sizeOf(blocksA, indexA, count);
			posB += sizeOf(blocksB, indexB, count);
			indexA += count;
			indexB += count;
			continue;
		}
		if (!open) {
			open = { fromA: posA, toA: posA, fromB: posB, toB: posB };
			hunks.push(open);
		}
		if (part.removed) {
			posA += sizeOf(blocksA, indexA, count);
			indexA += count;
		} else {
			posB += sizeOf(blocksB, indexB, count);
			indexB += count;
		}
		open.toA = posA;
		open.toB = posB;
	}

	// Last first, so earlier positions in the old document stay valid.
	for (const { fromA, toA, fromB, toB } of hunks.reverse()) {
		const a = before.content.cut(fromA, toA);
		const b = next.content.cut(fromB, toB);
		const start = a.findDiffStart(b);
		if (start === null) continue;
		let { a: endA, b: endB } = a.findDiffEnd(b) ?? { a: a.size, b: b.size };
		const overlap = start - Math.min(endA, endB);
		if (overlap > 0) {
			endA += overlap;
			endB += overlap;
		}
		tr.replace(fromA + start, fromA + endA, next.slice(fromB + start, fromB + endB));
	}
}

const readBackBlocks = new WeakMap<Node, string>();

/** A block's Markdown after a trip through Markdown and back, as a reload would give it. */
function readBack(block: Node): string {
	let markdown = readBackBlocks.get(block);
	if (markdown === undefined) {
		const once = tiptapDocToMarkdown({ type: "doc", content: [block.toJSON()] });
		markdown = tiptapDocToMarkdown(markdownToTiptapDoc(once));
		readBackBlocks.set(block, markdown);
	}
	return markdown;
}

function childrenOf(node: Node): Node[] {
	const children: Node[] = [];
	node.forEach((child) => {
		children.push(child);
	});
	return children;
}
