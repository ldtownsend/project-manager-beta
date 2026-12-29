import { selectionToMarkdown } from "@pm/editor";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { CommandId } from "../commands/registry.js";
import { applyFormatCommand, isFormatActive } from "./formatCommands";
import type { WikiTarget } from "./LinkPopover";
import { LINK_CREATION_REQUESTED_EVENT } from "./SmartLinkExtension";

/**
 * The editor's right-click menu (Work Item 217), modelled on Obsidian's: what
 * it holds, apart from how it is drawn (`EditorContextMenu.tsx`), so a unit
 * test can read it and the app can add its own entries.
 */

/** An entry that does something. `shortcut` names the command whose key is shown beside it. */
export type EditorMenuAction = {
	kind: "action";
	id: string;
	label: string;
	disabled?: boolean;
	checked?: boolean;
	shortcut?: CommandId;
	run: () => void | Promise<void>;
};

/** An entry that opens a list of its own, as Format › does. */
export type EditorMenuSubmenu = {
	kind: "submenu";
	id: string;
	label: string;
	items: EditorMenuAction[];
};

export type EditorMenuItem = EditorMenuAction | EditorMenuSubmenu;

/** The menu's own groups, in the order it draws them, a line between each. */
export const EDITOR_MENU_GROUPS = [
	"links",
	"selection",
	"format",
	"clipboard",
] as const;
export type EditorMenuGroupId = (typeof EDITOR_MENU_GROUPS)[number];

/**
 * An entry the app adds (New Chat with selection, Work Item 216): into one of
 * the menu's own groups, at its end, or into a group of the app's own, named
 * by any other string. The app's own groups come first, in the order their
 * entries are given.
 */
export type EditorMenuEntry = {
	group: EditorMenuGroupId | (string & {});
	item: EditorMenuItem;
};

/** What the menu was opened on: the editor and its selection, read once as it opens. */
export type EditorMenuContext = {
	editor: Editor;
	/** The selection as plain text; empty for a caret. */
	text: string;
	/** The selection as Markdown, as it would be copied; empty for a caret. */
	markdown: string;
};

/** What the menu needs from the app around the editor. */
export type EditorMenuHost = {
	/** Searches the Workspace for the text. Without it, Search for "…" is disabled. */
	onSearch?: (text: string) => void;
	/**
	 * Makes a new note holding the Markdown, and names it for a link; null when
	 * it couldn't (the app says why). Without it, Extract current selection… is disabled.
	 */
	onExtract?: (markdown: string, text: string) => Promise<WikiTarget | null>;
	/** Entries the app adds, read each time the menu opens. */
	entries?: (context: EditorMenuContext) => EditorMenuEntry[];
	/** Tells the person something went wrong. */
	onMessage?: (message: string, type: "success" | "error") => void;
};

/** The longest selection a Search for "…" label quotes before cutting it short. */
const QUOTE_LENGTH = 24;

export function editorMenuContext(editor: Editor): EditorMenuContext {
	const { selection, doc } = editor.state;
	if (selection.empty) return { editor, text: "", markdown: "" };
	return {
		editor,
		text: doc.textBetween(selection.from, selection.to, "\n", " "),
		markdown: selectionToMarkdown(selection).trimEnd(),
	};
}

/** The menu's groups, each a list of entries; empty groups are left out. */
export function editorMenuGroups(
	context: EditorMenuContext,
	host: EditorMenuHost,
): EditorMenuItem[][] {
	const { editor, text, markdown } = context;
	const selected = text.trim() !== "";
	const own: Record<EditorMenuGroupId, EditorMenuItem[]> = {
		links: [
			action("add-link", "Add link", () => addLink(editor), {
				shortcut: "editor.link",
			}),
			action("add-external-link", "Add external link", () =>
				addLink(editor),
			),
		],
		selection: [
			action("select-all", "Select all", () => {
				editor.chain().focus(undefined, { scrollIntoView: false }).selectAll().run();
			}),
			action(
				"search",
				selected ? `Search for "${quote(text)}"` : `Search for "…"`,
				() => host.onSearch?.(text.trim()),
				{ disabled: !selected || !host.onSearch },
			),
			action(
				"extract",
				"Extract current selection…",
				() => extractSelection(editor, markdown, text, host),
				{ disabled: !selected || !host.onExtract },
			),
		],
		format: [
			submenu("format", "Format", [
				formatAction(editor, "bold", "Bold", "editor.bold"),
				formatAction(editor, "italic", "Italic", "editor.italic"),
				formatAction(editor, "strike", "Strikethrough", "editor.strike"),
				action(
					"code",
					"Code",
					() => {
						editor
							.chain()
							.focus(undefined, { scrollIntoView: false })
							.toggleCode()
							.run();
					},
					{ checked: editor.isActive("code"), shortcut: "editor.code" },
				),
			]),
			submenu("paragraph", "Paragraph", [
				formatAction(editor, "paragraph", "Text"),
				formatAction(editor, "heading1", "Heading 1", "editor.heading-1"),
				formatAction(editor, "heading2", "Heading 2", "editor.heading-2"),
				formatAction(editor, "heading3", "Heading 3", "editor.heading-3"),
				formatAction(
					editor,
					"bulletList",
					"Bulleted list",
					"editor.bullet-list",
				),
				formatAction(
					editor,
					"orderedList",
					"Numbered list",
					"editor.ordered-list",
				),
				formatAction(editor, "taskList", "To-do list", "editor.task-list"),
				formatAction(editor, "blockquote", "Quote", "editor.blockquote"),
			]),
			submenu("insert", "Insert", [
				action(
					"table",
					"Table",
					() => {
						editor
							.chain()
							.focus(undefined, { scrollIntoView: false })
							.insertTable({ rows: 3, cols: 3, withHeaderRow: true })
							.run();
					},
					// Table cells hold only inline content.
					{ disabled: editor.isActive("table") },
				),
				action(
					"divider",
					"Divider",
					() => applyFormatCommand(editor, "divider"),
					{ disabled: editor.isActive("table") },
				),
			]),
		],
		clipboard: [
			action("cut", "Cut", () => cutOrCopy(editor, "cut"), {
				disabled: !selected,
			}),
			action("copy", "Copy", () => cutOrCopy(editor, "copy"), {
				disabled: !selected,
			}),
			action("paste", "Paste", () => paste(editor, false, host)),
			action("paste-plain", "Paste as plain text", () =>
				paste(editor, true, host),
			),
		],
	};

	const added = host.entries?.(context) ?? [];
	const groups = new Map<string, EditorMenuItem[]>();
	for (const { group, item } of added) {
		if (isOwnGroup(group)) own[group].push(item);
		else groups.set(group, [...(groups.get(group) ?? []), item]);
	}
	return [...groups.values(), ...EDITOR_MENU_GROUPS.map((id) => own[id])].filter(
		(group) => group.length > 0,
	);
}

function isOwnGroup(group: string): group is EditorMenuGroupId {
	return (EDITOR_MENU_GROUPS as readonly string[]).includes(group);
}

function action(
	id: string,
	label: string,
	run: () => void | Promise<void>,
	options: Partial<Pick<EditorMenuAction, "disabled" | "checked" | "shortcut">> = {},
): EditorMenuAction {
	return { kind: "action", id, label, run, ...options };
}

function submenu(
	id: string,
	label: string,
	items: EditorMenuAction[],
): EditorMenuSubmenu {
	return { kind: "submenu", id, label, items };
}

function formatAction(
	editor: Editor,
	kind: Parameters<typeof applyFormatCommand>[1],
	label: string,
	shortcut?: CommandId,
): EditorMenuAction {
	return action(kind, label, () => applyFormatCommand(editor, kind), {
		checked: isFormatActive(editor, kind),
		shortcut,
	});
}

function quote(text: string): string {
	const oneLine = text.trim().replace(/\s+/g, " ");
	return oneLine.length > QUOTE_LENGTH
		? `${oneLine.slice(0, QUOTE_LENGTH - 1).trimEnd()}…`
		: oneLine;
}

/**
 * A link on the selection, its target typed or picked from the Notes in the
 * link popover; at a caret, the popover `[[` opens, for a new linked text.
 * Wiki and web links share that one popover, so Add link and Add external
 * link start the same way: the target typed tells them apart.
 */
function addLink(editor: Editor) {
	editor.commands.focus(undefined, { scrollIntoView: false });
	if (!editor.state.selection.empty) {
		editor.commands.toggleLinkAtSelection();
		return;
	}
	window.dispatchEvent(
		new CustomEvent(LINK_CREATION_REQUESTED_EVENT, {
			detail: { pos: editor.state.selection.from },
		}),
	);
}

/** Cut and Copy go through the editor's own clipboard handling, as ⌘X and ⌘C do. */
function cutOrCopy(editor: Editor, command: "cut" | "copy") {
	editor.commands.focus(undefined, { scrollIntoView: false });
	document.execCommand(command);
}

/**
 * Pastes what the clipboard holds as ⌘V would: its text, HTML and images are
 * handed to the editor in a paste event, so the editor's own paste handling
 * (images saved beside the note, Markdown and links recognised) runs on them.
 * Plain text hands over only the text.
 */
async function paste(editor: Editor, plain: boolean, host: EditorMenuHost) {
	editor.commands.focus(undefined, { scrollIntoView: false });
	const data = new DataTransfer();
	try {
		if (plain) {
			data.setData("text/plain", await navigator.clipboard.readText());
		} else {
			for (const item of await navigator.clipboard.read()) {
				for (const type of item.types) {
					const blob = await item.getType(type);
					if (type === "text/plain" || type === "text/html")
						data.setData(type, await blob.text());
					else if (type.startsWith("image/"))
						data.items.add(
							new File([blob], `pasted.${type.slice("image/".length)}`, {
								type,
							}),
						);
				}
			}
		}
	} catch {
		host.onMessage?.("Couldn't read the clipboard.", "error");
		return;
	}
	if (data.items.length === 0) return;
	editor.view.dom.dispatchEvent(
		new ClipboardEvent("paste", {
			clipboardData: data,
			bubbles: true,
			cancelable: true,
		}),
	);
}

/**
 * Moves the selection into a new note and leaves a link to it in its place.
 * The selection is replaced only if it is still there, unchanged, once the
 * note is made.
 */
async function extractSelection(
	editor: Editor,
	markdown: string,
	text: string,
	host: EditorMenuHost,
) {
	if (!host.onExtract) return;
	const { from, to } = editor.state.selection;
	const target = await host.onExtract(markdown, text);
	if (!target || editor.isDestroyed) return;
	const linkType = editor.state.schema.marks.link;
	const unchanged =
		to <= editor.state.doc.content.size &&
		editor.state.doc.textBetween(from, to, "\n", " ") === text;
	if (!linkType || !unchanged) {
		host.onMessage?.(
			`Made ${target.title}, but the selection changed, so no link was left in its place.`,
			"error",
		);
		return;
	}
	const link = editor.state.schema.text(target.title, [
		linkType.create({ href: target.path, kind: "wiki", target: target.target }),
	]);
	const tr = editor.state.tr.replaceWith(from, to, link);
	tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(to)));
	editor.view.dispatch(tr.scrollIntoView());
	editor.commands.focus(undefined, { scrollIntoView: false });
}
