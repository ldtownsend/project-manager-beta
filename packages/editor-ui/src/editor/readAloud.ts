import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { readAloudSegments, selectionSegments, type ReadAloudSegment } from "./readAloudSegments";

export {
	CODE_BLOCK_MARKER,
	cutFirstChunk,
	firstClauseBreak,
	readAloudSegments,
	segmentAt,
	selectionSegments,
	splitSentences,
	TABLE_MARKER,
	type ReadAloudSegment,
} from "./readAloudSegments";

/** The part of the document being read: a sentence's text, or with `block` a whole node. */
type Shown = { from: number; to: number; block: boolean };

/** The mark, and how many times it has been set: a change of document that comes with a new mark is not an edit. */
type MarkState = { decorations: DecorationSet; shows: number };

const key = new PluginKey<MarkState>("readAloud");

/** The class on the sentence, or the block, being read. */
export const READ_ALOUD_CLASS = "pm-read-aloud";

/**
 * An editor extension for Read aloud (Work Item 148) and its handle, made
 * once per editor as `createSelectionReader` is. The handle gives what the
 * document says, sentence by sentence, and marks the one being read: a
 * decoration, so the document and the file are never changed, and it is kept
 * in view. `onEdit` is told when the document changes, which ends a read: the
 * segments it was reading are no longer the text's. The mark stays on its text
 * until `show(null)` takes it away.
 */
export function createReadAloudReader() {
	// Every editor made from the extension, newest last. In development React's strict mode renders
	// twice, so a second, empty editor is made and thrown away without being destroyed; holding only
	// the newest made Read aloud say "nothing to read" there (Work Item 185).
	const made = new Set<Editor>();
	/** The editor on screen, once one has been: it stays the one read while its Tab is hidden. */
	let onScreen: Editor | null = null;
	const edits = new Set<() => void>();
	const extension = Extension.create({
		name: "readAloudReader",
		onDestroy() {
			made.delete(this.editor);
			if (onScreen === this.editor) onScreen = null;
		},
		addProseMirrorPlugins() {
			// Taken here, not in onCreate, which Tiptap calls a tick after the editor is made.
			made.add(this.editor);
			return [
				new Plugin({
					key,
					state: {
						init: (): MarkState => ({ decorations: DecorationSet.empty, shows: 0 }),
						apply(tr, state): MarkState {
							const next = tr.getMeta(key) as Shown | "clear" | undefined;
							if (next === "clear") return { decorations: DecorationSet.empty, shows: state.shows + 1 };
							// The mark follows the text it is on; whoever is reading takes it away when told of the edit.
							if (!next) return tr.docChanged ? { ...state, decorations: state.decorations.map(tr.mapping, tr.doc) } : state;
							const { from, to, block } = next;
							const fits = from >= 0 && to <= tr.doc.content.size && from < to;
							return {
								decorations: fits
									? DecorationSet.create(tr.doc, [
											block
												? Decoration.node(from, to, { class: READ_ALOUD_CLASS })
												: Decoration.inline(from, to, { class: READ_ALOUD_CLASS }),
										])
									: DecorationSet.empty,
								shows: state.shows + 1,
							};
						},
					},
					props: { decorations: (state) => key.getState(state)?.decorations },
					view: () => ({
						update(view, previous) {
							if (view.state.doc.eq(previous.doc)) return;
							// Setting the mark can itself be followed by a change that is nobody's edit: the
							// editor adds an empty last line after a closing code block on its first transaction.
							if (key.getState(view.state)?.shows !== key.getState(previous)?.shows) return;
							for (const edit of edits) edit();
						},
					}),
				}),
			];
		},
	});

	const live = (): Editor | null => {
		if (onScreen && !onScreen.isDestroyed) return onScreen;
		const alive = [...made].filter((editor) => !editor.isDestroyed);
		onScreen = alive.find((editor) => editor.view.dom.isConnected) ?? null;
		// None is in the page, as in a test: the newest.
		return onScreen ?? alive.at(-1) ?? null;
	};

	return {
		extension,
		/** What the document says, in order; empty when there is no editor. */
		segments: (): ReadAloudSegment[] => {
			const current = live();
			return current ? readAloudSegments(current.state.doc) : [];
		},
		/** Where the caret is, as a document position (a selection's start); null when there is no editor. */
		caret: (): number | null => live()?.state.selection.from ?? null,
		/**
		 * What the selection says, all of it and nothing else (Work Item 149);
		 * null when nothing is selected, or there is no editor.
		 */
		selected: (): ReadAloudSegment[] | null => {
			const current = live();
			if (!current || current.state.selection.empty) return null;
			const { from, to } = current.state.selection;
			return selectionSegments(current.state.doc, from, to);
		},
		/** Marks the part being read and brings it into view; null clears the mark. */
		show(shown: Shown | null) {
			const current = live();
			if (!current) return;
			current.view.dispatch(
				current.state.tr.setMeta(key, shown ?? "clear").setMeta("addToHistory", false),
			);
			if (!shown) return;
			current.view.dom
				.querySelector(`.${READ_ALOUD_CLASS}`)
				?.scrollIntoView({ block: "nearest", behavior: "smooth" });
		},
		/** Calls `listener` after each change to the document; returns a way to stop. */
		onEdit(listener: () => void) {
			edits.add(listener);
			return () => {
				edits.delete(listener);
			};
		},
	};
}

export type ReadAloudReader = ReturnType<typeof createReadAloudReader>;
