import { tiptapDocToMarkdown } from "@pm/editor";
import { Extension, type Editor, type JSONContent } from "@tiptap/core";
import { Selection, type EditorState } from "@tiptap/pm/state";

/** Text selected in a note, as Markdown, with the file lines (from 1) it spans. */
export type SelectionInFile = {
	text: string;
	startLine: number;
	endLine: number;
};

// Private-use characters the Markdown serializer passes through untouched.
const START = "";
const END = "";

/**
 * Where the editor's selection is in the file it saves to (`fileText`, with
 * any frontmatter the editor keeps out of its body). The selection's ends are
 * marked in a copy of the document, which is then written out as the file
 * would be, so the text and lines are the file's own, Markdown and all.
 * Null when nothing is selected.
 */
export function selectionInFile(
	state: EditorState,
	fileText: string,
): SelectionInFile | null {
	if (state.selection.empty) return null;
	const { doc, schema } = state;
	// A selection of whole blocks (or all) may end outside text: mark the nearest text positions.
	const from = Selection.near(doc.resolve(state.selection.from), 1).from;
	const to = Selection.near(doc.resolve(state.selection.to), -1).to;
	if (to <= from) return null;
	let marked: string;
	try {
		// Bare text, without the marks around it, so an end never lands inside `**…**`.
		const tr = state.tr
			.insert(to, schema.text(END))
			.insert(from, schema.text(START));
		marked = tiptapDocToMarkdown(tr.doc.toJSON() as JSONContent);
	} catch {
		return null;
	}
	const start = marked.indexOf(START);
	const end = marked.indexOf(END);
	if (start === -1 || end < start) return null;

	// Trailing blank lines aside: the editor keeps an empty paragraph after a closing heading, which the file needn't have.
	const body = tiptapDocToMarkdown(doc.toJSON() as JSONContent).trimEnd();
	const file = fileText.trimEnd();
	const before = file.endsWith(body)
		? file.slice(0, file.length - body.length)
		: "";
	const linesBefore = before.split("\n").length - 1;
	const lineAt = (index: number) =>
		linesBefore + marked.slice(0, index).split("\n").length;
	return {
		text: marked.slice(start + START.length, end),
		startLine: lineAt(start),
		endLine: lineAt(end),
	};
}

/**
 * An editor extension that keeps hold of its editor, so its selection can be
 * read while focus is elsewhere (in a Chat, say), and that reader.
 */
export function createSelectionReader() {
	let editor: Editor | null = null;
	const extension = Extension.create({
		name: "selectionReader",
		onCreate() {
			editor = this.editor;
		},
		onDestroy() {
			if (editor === this.editor) editor = null;
		},
	});
	return {
		extension,
		read: (fileText: string) =>
			editor && !editor.isDestroyed
				? selectionInFile(editor.state, fileText)
				: null,
	};
}
