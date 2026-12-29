import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import "./TagExtension.css";

/**
 * Not in Hubble: Obsidian-style tags (Work Item 212). `#tag` in a Note's text
 * is drawn as a pill, ⌘-clicked (Ctrl-clicked) to see every Note with it as a
 * link is, and `#` offers the tags already in use. The pills are decorations:
 * the text stays as typed, so a Note's tags are saved as they were written.
 */

/** A tag in a stretch of text, `from` at its `#`. */
export type TagRange = { tag: string; from: number; to: number };

export type TagOptions = {
	/** The tags in a text, where its code and links are already blanked out: the app's tag grammar. */
	findTags: (text: string) => TagRange[];
	/** The tags in use, most used first, offered as `#` is typed. */
	suggestions: () => readonly string[];
	/** A tag was opened: show every Note with it. */
	onOpenTag: (tag: string) => void;
};

export const TAG_CLASS = "pm-tag";
const MAX_SUGGESTIONS = 8;
/** Inline marks whose text holds no tags. */
const NOT_TAG_MARKS = new Set(["code", "link"]);
/** What the text before the caret ends with while a tag is being typed. */
const TYPING_TAG = /(?:^|\s)#([\p{L}\p{N}\p{M}_\-/]*)$/u;

/**
 * A textblock's text, one character per position, for the grammar: text in
 * code or a link blanked out, a hard break as a newline, any other inline
 * node as an object replacement character.
 */
export function textblockText(block: PMNode): string {
	let text = "";
	block.forEach((child) => {
		if (child.isText) {
			const blanked = child.marks.some((mark) => NOT_TAG_MARKS.has(mark.type.name));
			text += blanked ? " ".repeat(child.nodeSize) : (child.text ?? "");
		} else if (child.type.name === "hardBreak") {
			text += "\n".repeat(child.nodeSize);
		} else {
			text += "\uFFFC".repeat(child.nodeSize);
		}
	});
	return text;
}

function tagDecorations(doc: PMNode, findTags: TagOptions["findTags"]): DecorationSet {
	const decorations: Decoration[] = [];
	doc.descendants((node, pos) => {
		if (!node.isTextblock) return true;
		if (node.type.spec.code) return false;
		for (const { tag, from, to } of findTags(textblockText(node))) {
			decorations.push(
				Decoration.inline(pos + 1 + from, pos + 1 + to, {
					class: TAG_CLASS,
					"data-tag": tag,
				}),
			);
		}
		return false;
	});
	return DecorationSet.create(doc, decorations);
}

/** The tag being typed at the caret: where its `#` is and what follows it. */
export function typedTag(state: EditorState): { from: number; to: number; query: string } | null {
	const { selection } = state;
	if (!selection.empty) return null;
	const $pos = selection.$from;
	const block = $pos.parent;
	if (!block.isTextblock || block.type.spec.code) return null;
	const before = textblockText(block).slice(0, $pos.parentOffset);
	const match = TYPING_TAG.exec(before);
	if (!match) return null;
	const query = match[1]!;
	const to = $pos.pos;
	return { from: to - query.length - 1, to, query };
}

/** The tags in use that fit what's typed: those starting with it first, then those holding it. */
export function matchingTags(tags: readonly string[], query: string): string[] {
	const wanted = query.toLowerCase();
	const starts: string[] = [];
	const holds: string[] = [];
	for (const tag of tags) {
		const name = tag.toLowerCase();
		if (name === wanted) continue;
		if (name.startsWith(wanted)) starts.push(tag);
		else if (name.includes(wanted)) holds.push(tag);
	}
	return [...starts, ...holds].slice(0, MAX_SUGGESTIONS);
}

const tagsKey = new PluginKey<DecorationSet>("pmTags");

export const TagExtension = Extension.create<TagOptions>({
	name: "pmTags",
	addOptions() {
		return { findTags: () => [], suggestions: () => [], onOpenTag: () => {} };
	},
	addProseMirrorPlugins() {
		const options = this.options;
		const menu = createSuggestionMenu(options);
		const tagAt = (event: MouseEvent) =>
			(event.target as HTMLElement | null)?.closest?.(`.${TAG_CLASS}`)?.getAttribute("data-tag") ?? null;
		return [
			new Plugin<DecorationSet>({
				key: tagsKey,
				state: {
					init: (_, state) => tagDecorations(state.doc, options.findTags),
					apply: (tr, decorations) =>
						tr.docChanged ? tagDecorations(tr.doc, options.findTags) : decorations,
				},
				props: {
					decorations: (state) => tagsKey.getState(state),
					handleKeyDown: (_view, event) => menu.keyDown(event),
					handleDOMEvents: {
						blur: () => {
							menu.hide();
							return false;
						},
						// As a link: ⌘-click (Ctrl-click) while editing, a plain click when read-only.
						mousedown: (view, event) => {
							if (event.button !== 0) return false;
							if (view.editable && !event.metaKey && !event.ctrlKey) return false;
							const tag = tagAt(event);
							if (!tag) return false;
							event.preventDefault();
							options.onOpenTag(tag);
							return true;
						},
					},
				},
				view: (view) => {
					menu.update(view);
					return { update: (view) => menu.update(view), destroy: () => menu.destroy() };
				},
			}),
		];
	},
});

/**
 * The `#` suggestions: a list under the tag being typed. ↑ and ↓ move through
 * it, Enter or Tab writes the tag and a space, Escape hides it until the caret
 * leaves the tag.
 */
function createSuggestionMenu(options: TagOptions) {
	let element: HTMLDivElement | null = null;
	let current: { view: EditorView; from: number; to: number; tags: string[]; selected: number } | null = null;
	/** Where the `#` was when Escape hid the list. */
	let dismissedAt: number | null = null;

	function hide() {
		element?.remove();
		element = null;
		current = null;
	}

	function accept(index: number) {
		if (!current) return;
		const tag = current.tags[index];
		if (tag === undefined) return;
		const { view, from, to } = current;
		hide();
		view.dispatch(view.state.tr.insertText(`#${tag} `, from, to));
		view.focus();
	}

	function render() {
		if (!current) return;
		element ??= document.createElement("div");
		const menu = element;
		menu.className = "pm-tag-suggestions";
		menu.setAttribute("role", "listbox");
		menu.setAttribute("aria-label", "Tag suggestions");
		menu.replaceChildren(
			...current.tags.map((tag, index) => {
				const option = document.createElement("div");
				option.setAttribute("role", "option");
				option.setAttribute("aria-selected", String(index === current!.selected));
				option.textContent = `#${tag}`;
				// Keep the editor's focus and caret.
				option.addEventListener("mousedown", (event) => {
					event.preventDefault();
					accept(index);
				});
				return option;
			}),
		);
		const coords = current.view.coordsAtPos(current.from);
		menu.style.left = `${coords.left}px`;
		menu.style.top = `${coords.bottom + 4}px`;
		if (!menu.isConnected) document.body.append(menu);
	}

	return {
		update(view: EditorView) {
			const typed = view.editable && view.hasFocus() ? typedTag(view.state) : null;
			if (!typed || typed.from === dismissedAt) {
				if (!typed) dismissedAt = null;
				hide();
				return;
			}
			const tags = matchingTags(options.suggestions(), typed.query);
			if (tags.length === 0) {
				hide();
				return;
			}
			const same = current?.from === typed.from && current.tags.join("\n") === tags.join("\n");
			current = { view, from: typed.from, to: typed.to, tags, selected: same ? current!.selected : 0 };
			render();
		},
		keyDown(event: KeyboardEvent): boolean {
			if (!current) return false;
			const count = current.tags.length;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				current.selected = (current.selected + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
				render();
				return true;
			}
			if (event.key === "Enter" || event.key === "Tab") {
				accept(current.selected);
				return true;
			}
			if (event.key === "Escape") {
				dismissedAt = current.from;
				hide();
				return true;
			}
			return false;
		},
		hide,
		destroy: hide,
	};
}
