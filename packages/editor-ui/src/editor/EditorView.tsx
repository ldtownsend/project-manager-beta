import { useEventListener } from "../core/events.js";
import {
	ContextMenuSpellcheckExtension,
	combineMarkdownFrontMatter,
	FakeSelectionExtension,
	FindExtension,
	HeadingExtension,
	InlineCodeExtension,
	LinkExtension,
	listExtensions,
	MarkdownRolloverExtension,
	markdownToTiptapDoc,
	parseMarkdownFrontMatter,
	RichTextClipboardExtension,
	selectionToMarkdown,
	serializeFrontMatter,
	tiptapDocToMarkdown,
} from "@pm/editor";
import type { Editor } from "@tiptap/core";
import { TaskItem } from "@tiptap/extension-list";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { closeHistory } from "@tiptap/pm/history";
import {
	EditorContent,
	type EditorOptions,
	type JSONContent,
} from "@tiptap/react";
import { type ReactNode, useRef, useState } from "react";
import { clearActiveEditor, setActiveEditor } from "./activeEditor";
import { type EditorAttachment, revealAttachment } from "./attachments";
import { createAutoAttachResource } from "./autoAttach";
import { CODE_BLOCK_COPY_EVENT, HubbleCodeBlock } from "./CodeBlockExtension";
import { EmptyBlockDirectionExtension } from "./EmptyBlockDirectionExtension";
import { LinkClickExtension, type OpenExternalLink } from "./LinkClickExtension";
export type { OpenExternalLink, OpenLinkOptions } from "./LinkClickExtension";
import { LinkCreationGhostExtension } from "./LinkCreationGhostExtension";
import { LinkPopover, type WikiTarget } from "./LinkPopover";
import { replaceEditorContent } from "./replaceEditorContent";
import { SlashCommandMenu } from "./SlashCommandMenu";
import { SmartLinkExtension } from "./SmartLinkExtension";
import { TableCellSelectionExtension } from "./TableCellSelectionExtension";
import {
	MarkdownTableCell,
	MarkdownTableHeader,
} from "./TableMarkdownExtensions";
import { ToolEditHighlight } from "./ToolEditHighlight";
import { VirtualCursor } from "./VirtualCursor";
import "./EditorView.css";
import {
	EditorCommandShortcuts,
	starterKitWithRegistryShortcuts,
} from "./EditorCommandShortcuts";
import {
	FilePropertiesPanel,
	type FrontMatterState,
	frontMatterStateFromMarkdown,
} from "./FilePropertiesPanel";
import { FindBar, type FindRequest } from "./FindBar";
import type { FileProperty } from "@pm/editor";
import { PropertiesDisclosure } from "./PropertiesDisclosure";

export type { FindRequest };
import { FormatCommandMenu } from "./FormatCommandMenu";
import { EditorContextMenu } from "./EditorContextMenu";
import type { EditorMenuHost } from "./editorMenuModel";
export type {
	EditorMenuContext,
	EditorMenuEntry,
	EditorMenuHost,
	EditorMenuItem,
} from "./editorMenuModel";
import {
	FormattingStatusBar,
	type SpellcheckStatus,
} from "./FormattingStatusBar";
import {
	FrontMatterHistory,
	FrontMatterStep,
	readFrontMatter,
} from "./frontMatterHistory";
import { SelectionFormattingToolbar } from "./SelectionFormattingToolbar";
import { useEditorDocument } from "./useEditorDocument";
import type { VirtualCursorMode } from "./virtualCursorMode";

export type { WikiTarget };
export type { FileProperty };

export type EditorViewProps = {
	path: string;
	/** Stable note identity; physical paths may change without replacing a note. */
	documentId?: string;
	/** Keep undo history when the same note receives rewritten Markdown. */
	preserveHistoryOnUpdate?: boolean;
	undoableUpdate?: string;
	initialMarkdown: string;
	editable?: boolean;
	wikiTargets?: WikiTarget[];
	extensions?: EditorOptions["extensions"];
	editorProps?: EditorOptions["editorProps"];
	onPaste?: (editor: Editor, event: ClipboardEvent) => boolean;
	onDrop?: (editor: Editor, event: DragEvent) => boolean;
	saveDebounceMs?: number;
	onLocalChange: (path: string, markdown: string) => void;
	onSave: (path: string, markdown: string) => void | Promise<void>;
	onScrollContainerChange?: (el: HTMLDivElement | null) => void;
	onOpenExternalLink: OpenExternalLink;
	onOpenWikiLink: (target: string) => void | Promise<void>;
	onMessage?: (message: string, type: "success" | "error") => void;
	onAttach?: (attachment: EditorAttachment) => void;
	autoAttachSession?: string;
	onAutoAttach?: (attachment: EditorAttachment) => boolean;
	attachmentToReveal?: EditorAttachment;
	onAttachmentRevealed?: (success: boolean) => void;
	/** Footer status for non-default spellcheck languages. Desktop-only. */
	spellcheckStatus?: SpellcheckStatus | null;
	/** Not in Hubble: opens the find bar on a query, selecting a match (#48). */
	findRequest?: FindRequest;
	/** Not in Hubble: the properties panel starts folded to one line, which opens it. */
	propertiesCollapsible?: boolean;
	/** Not in Hubble: what the folded line shows in place of a count, from the properties as they are. */
	propertiesSummary?: (properties: FileProperty[]) => ReactNode;
	/**
	 * Not in Hubble: drawn between the properties and the body, from the
	 * properties as they are (Work Item 26). `setProperties` commits a change
	 * to them as the properties panel does: one undoable step, saved like an edit.
	 */
	heading?: (properties: FileProperty[], setProperties: SetProperties) => ReactNode;
	/**
	 * Not in Hubble: fields the app edits with its own controls (Work Item 14),
	 * drawn at the top of the properties panel in place of their rows.
	 * `edit` rewrites the front matter's YAML text, as one undoable step saved
	 * like an edit, so the app can change only the lines it means to.
	 */
	fields?: {
		/** The keys `render` edits, or which keys it edits (an app's dotted Custom field keys, say). */
		keys: readonly string[] | ((key: string) => boolean);
		render: (
			properties: FileProperty[],
			edit: EditFrontMatter,
			body: EditorBody,
		) => ReactNode;
	};
	/**
	 * Not in Hubble: what the right-click menu (Work Item 217) needs from the
	 * app, Workspace search and new notes, and the entries the app adds to it.
	 */
	contextMenu?: Omit<EditorMenuHost, "onMessage">;
};

export type SetProperties = (update: (properties: FileProperty[]) => FileProperty[]) => void;

/** Rewrites the front matter's YAML, without its `---` fences. */
export type EditFrontMatter = (update: (frontMatter: string) => string) => void;

/**
 * Not in Hubble: what the app's fields see of the body, and may add to (an app's
 * long-text sections, say): its `##` headings as they are, outside code.
 */
export type EditorBody = {
	headings: readonly string[];
	/** Adds a `## heading` at the end of the body, with the caret on the empty line under it. */
	addSection: (heading: string) => void;
};

/** The text of a Markdown body's `##` headings, outside code fences. */
export function levelTwoHeadings(markdown: string): string[] {
	const headings: string[] = [];
	let fence: string | null = null;
	for (const line of markdown.split(/\r?\n/)) {
		const fenceMatch = /^\s*(```|~~~)/.exec(line);
		if (fenceMatch)
			fence =
				fence === null ? fenceMatch[1]! : fence === fenceMatch[1] ? null : fence;
		const heading = fence === null ? /^##\s+(.+?)\s*#*\s*$/.exec(line) : null;
		if (heading) headings.push(heading[1]!);
	}
	return headings;
}

export function EditorView({
	path,
	documentId = path,
	preserveHistoryOnUpdate = false,
	undoableUpdate,
	initialMarkdown,
	editable = true,
	wikiTargets = [],
	extensions = [],
	editorProps,
	onPaste,
	onDrop,
	saveDebounceMs,
	onLocalChange,
	onSave,
	onScrollContainerChange,
	onOpenExternalLink,
	onOpenWikiLink,
	onMessage,
	onAttach,
	onAutoAttach,
	autoAttachSession,
	attachmentToReveal,
	onAttachmentRevealed,
	spellcheckStatus,
	findRequest,
	propertiesCollapsible = false,
	propertiesSummary,
	heading,
	fields,
	contextMenu,
}: EditorViewProps) {
	const [propertiesOpen, setPropertiesOpen] = useState(false);
	const initialFrontMatter = parseMarkdownFrontMatter(initialMarkdown);
	const initialFrontMatterRaw =
		initialFrontMatter.type === "none" ? "" : initialFrontMatter.raw;
	const partsRef = useRef({
		body: initialFrontMatter.body,
		frontMatter: initialFrontMatterRaw,
	});
	const editorViewportRef = useRef<HTMLDivElement | null>(null);
	const [editorViewportEl, setEditorViewportEl] =
		useState<HTMLDivElement | null>(null);
	const [cursorModeOverride, setCursorModeOverride] =
		useState<VirtualCursorMode | null>(null);
	const [frontMatterState, setFrontMatterState] = useState(() =>
		frontMatterStateFromMarkdown(initialMarkdown),
	);
	const frontMatterStateRef = useRef(frontMatterState);
	// Not in Hubble: the body's headings, for the app's fields (`EditorBody`); a new array only when they change.
	const [bodyHeadings, setBodyHeadings] = useState(() =>
		levelTwoHeadings(initialFrontMatter.body),
	);
	const showBodyHeadings = (body: string) => {
		const next = levelTwoHeadings(body);
		setBodyHeadings((current) =>
			current.join("\n") === next.join("\n") ? current : next,
		);
	};
	const editorRef = useRef<Editor | null>(null);
	const [autoAttach] = useState(createAutoAttachResource);
	const latestReveal = useRef<EditorAttachment | undefined>(undefined);

	// Only used at editor creation. Later file loads sync through setContent.
	const [initialDoc] = useState(() =>
		markdownToTiptapDoc(initialFrontMatter.body),
	);
	const [initialMetadata] = useState(() => ({
		raw: initialFrontMatterRaw,
		properties: frontMatterState,
	}));

	const { editor, publishEdit, editorRootRef, attachDocument } =
		useEditorDocument({
			editable,
			textDirection: "auto",
			extensions: [
				autoAttach.extension,
				ToolEditHighlight,
				FrontMatterHistory.configure({ initial: initialMetadata }),
				...starterKitWithRegistryShortcuts({
					code: false,
					codeBlock: false,
					listItem: false,
					// Not in Hubble: StarterKit brings its own `link`, which clashed with LinkExtension's.
					link: false,
				}),
				InlineCodeExtension,
				HubbleCodeBlock,
				LinkExtension,
				RichTextClipboardExtension,
				SmartLinkExtension,
				LinkClickExtension.configure({
					onOpenExternalLink,
					onOpenWikiLink,
					requireModifier: editable,
				}),
				LinkCreationGhostExtension,
				ContextMenuSpellcheckExtension,
				EmptyBlockDirectionExtension,
				FakeSelectionExtension,
				FindExtension,
				HeadingExtension,
				MarkdownRolloverExtension,
				EditorCommandShortcuts,
				...listExtensions,
				...extensions,
				TaskItem.configure({ nested: true }),
				Table.configure({ resizable: true }),
				TableRow,
				MarkdownTableHeader,
				MarkdownTableCell,
				TableCellSelectionExtension,
			],
			content: initialDoc,
			editorProps: {
				...editorProps,
				attributes: {
					...editorProps?.attributes,
					"data-editor-input": "",
				},
				handlePaste: (view, event, slice): boolean => {
					if (editorProps?.handlePaste?.(view, event, slice)) return true;
					const currentEditor = editorRef.current;
					if (!currentEditor || !onPaste) return false;
					return onPaste(currentEditor, event);
				},
				handleDrop: (view, event, slice, moved): boolean => {
					if (editorProps?.handleDrop?.(view, event, slice, moved)) return true;
					const currentEditor = editorRef.current;
					if (!currentEditor || !onDrop) return false;
					return onDrop(currentEditor, event);
				},
			},
			document: {
				path,
				documentId,
				text: initialMarkdown,
				initialLocalText: combineMarkdownFrontMatter(
					initialFrontMatterRaw,
					initialFrontMatter.body,
				),
				undoableUpdate,
				onLocalChange,
				onSave,
				saveDebounceMs,
				// Metadata steps leave the body unchanged, so TipTap skips its update event.
				readTransaction: ({ editor: current, transaction }) => {
					if (!transaction.docChanged || transaction.getMeta("preventUpdate"))
						return;
					const doc = current.getJSON() as JSONContent;
					if (hasUploadImage(doc)) return;
					const body = tiptapDocToMarkdown(doc);
					const metadata = readFrontMatter(current.state);
					const metadataChanged = transaction.steps.some(
						(step) => step instanceof FrontMatterStep,
					);
					// Body edits must retain a property-name draft that has not been committed yet.
					const frontMatter = metadataChanged
						? metadata.raw
						: partsRef.current.frontMatter;
					partsRef.current = { body, frontMatter };
					showBodyHeadings(body);
					const properties = metadata.properties;
					if (metadataChanged) {
						frontMatterStateRef.current = properties;
						setFrontMatterState(properties);
					}
					return combineMarkdownFrontMatter(frontMatter, body);
				},
				applyUpdate: (editor, markdown, undoable) => {
					const parsed = parseMarkdownFrontMatter(markdown);
					const frontMatter = parsed.type === "none" ? "" : parsed.raw;
					partsRef.current = { body: parsed.body, frontMatter };
					showBodyHeadings(parsed.body);
					const currentBody = tiptapDocToMarkdown(
						editor.getJSON() as JSONContent,
					);
					if (
						currentBody !== parsed.body ||
						readFrontMatter(editor.state).raw !== frontMatter
					) {
						const properties = frontMatterStateFromMarkdown(
							markdown,
							frontMatterStateRef.current,
						);
						frontMatterStateRef.current = properties;
						setFrontMatterState(properties);
						replaceEditorContent(
							editor,
							markdownToTiptapDoc(parsed.body),
							undoable,
							preserveHistoryOnUpdate,
							(tr) => {
								tr.step(
									new FrontMatterStep(readFrontMatter(editor.state), {
										raw: frontMatter,
										properties,
									}),
								);
							},
						);
					}
					return combineMarkdownFrontMatter(frontMatter, parsed.body);
				},
			},
		});
	/** Commits the properties as one history step, closed on both sides so Undo takes exactly it back. */
	const commitFrontMatter = (nextState: FrontMatterState, frontMatter: string) => {
		// Row IDs and unfinished drafts must travel with history; YAML cannot retain them.
		frontMatterStateRef.current = nextState;
		setFrontMatterState(nextState);
		partsRef.current = { ...partsRef.current, frontMatter };
		if (editor) editor.view.dispatch(closeHistory(editor.state.tr));
		editor?.commands.command(({ tr, state }) => {
			tr.step(
				new FrontMatterStep(readFrontMatter(state), {
					raw: frontMatter,
					properties: nextState,
				}),
			);
			return true;
		});
		if (editor) editor.view.dispatch(closeHistory(editor.state.tr));
	};
	/** The heading's way to change the properties: unreadable front matter can't be changed from outside the panel. */
	const setProperties: SetProperties = (update) => {
		const current = frontMatterStateRef.current;
		if (current.type === "invalid") return;
		const properties = update(current.properties);
		commitFrontMatter(
			properties.length === 0
				? { type: "none", properties }
				: { type: "valid", properties },
			serializeFrontMatter(properties),
		);
	};
	/** The fields' way to change the front matter as text, keeping every line they don't touch. */
	const editFrontMatter: EditFrontMatter = (update) => {
		const current = frontMatterStateRef.current;
		if (current.type === "invalid") return;
		const frontMatter = update(partsRef.current.frontMatter);
		const nextState = frontMatterStateFromMarkdown(
			combineMarkdownFrontMatter(frontMatter, ""),
			current,
		);
		if (nextState.type === "invalid") return;
		commitFrontMatter(nextState, frontMatter);
	};
	const body: EditorBody = {
		headings: bodyHeadings,
		addSection: (text) => {
			if (!editor || !editable) return;
			editor
				.chain()
				.insertContentAt(editor.state.doc.content.size, [
					{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] },
					{ type: "paragraph" },
				])
				.focus("end")
				.run();
		},
	};
	const setEditorViewport = (node: HTMLDivElement | null) => {
		if (!node) return;
		editorViewportRef.current = node;
		setEditorViewportEl(node);
		onScrollContainerChange?.(node);
		editorRef.current = editor;
		setActiveEditor(editor);

		return () => {
			editorViewportRef.current = null;
			setEditorViewportEl(null);
			onScrollContainerChange?.(null);
			editorRef.current = null;
			clearActiveEditor(editor);
		};
	};

	useEventListener(
		!editor || !editorViewportEl ? null : editorViewportEl,
		"mousedown",
		(event: MouseEvent) => {
			if (!editor || !editorViewportEl) return;
			if (event.target !== editorViewportEl) return;
			editor.commands.focus("end");
		},
	);

	useEventListener(
		!onMessage ? null : "window",
		CODE_BLOCK_COPY_EVENT,
		(event: Event) => {
			if (!onMessage) return;
			const detail = (event as CustomEvent).detail as
				| { message?: unknown; type?: unknown }
				| undefined;
			if (typeof detail?.message !== "string") return;
			onMessage(detail.message, detail.type === "error" ? "error" : "success");
		},
	);

	const attachRoot = (node: HTMLDivElement | null) => {
		autoAttach.setTarget(
			node && onAutoAttach
				? { path, session: autoAttachSession, attach: onAutoAttach }
				: null,
		);
		const cleanup = attachDocument(node);
		const previous = latestReveal.current;
		latestReveal.current = attachmentToReveal;
		if (
			node &&
			editor &&
			attachmentToReveal &&
			previous !== attachmentToReveal
		) {
			const selection = attachmentToReveal;
			// Parent document synchronization finishes in this commit before revealing its range.
			queueMicrotask(() => {
				if (
					node.isConnected &&
					!editor.isDestroyed &&
					latestReveal.current === selection
				)
					onAttachmentRevealed?.(revealAttachment(editor, selection));
			});
		}
		return cleanup;
	};
	return (
		<div
			className="relative flex h-full min-h-0 flex-col"
			ref={attachRoot}
			data-hubble-editor
		>
			<div
				className="editorViewport relative min-h-0 flex-1 overflow-auto overscroll-contain"
				ref={setEditorViewport}
			>
				{editable &&
					(propertiesCollapsible ? (
						<PropertiesDisclosure
							state={frontMatterState}
							open={propertiesOpen}
							onToggle={() => setPropertiesOpen((open) => !open)}
							summary={
								frontMatterState.type === "invalid"
									? undefined
									: propertiesSummary?.(frontMatterState.properties)
							}
						>
							<FilePropertiesPanel
								state={frontMatterState}
								committedState={
									editor
										? readFrontMatter(editor.state).properties
										: frontMatterState
								}
								onDraftChange={(nextState, frontMatter) => {
									partsRef.current = { ...partsRef.current, frontMatter };
									frontMatterStateRef.current = nextState;
									setFrontMatterState(nextState);
									// Keyboard navigation can unmount a focused field without a blur.
									// Publish its text now; commit one history step when editing ends.
									publishEdit(
										combineMarkdownFrontMatter(frontMatter, partsRef.current.body),
									);
								}}
								onChange={commitFrontMatter}
								hiddenKeys={fields?.keys}
							>
								{fields && frontMatterState.type !== "invalid"
									? fields.render(frontMatterState.properties, editFrontMatter, body)
									: null}
							</FilePropertiesPanel>
						</PropertiesDisclosure>
					) : (
						<FilePropertiesPanel
							state={frontMatterState}
							committedState={
								editor
									? readFrontMatter(editor.state).properties
									: frontMatterState
							}
							onDraftChange={(nextState, frontMatter) => {
								partsRef.current = { ...partsRef.current, frontMatter };
								frontMatterStateRef.current = nextState;
								setFrontMatterState(nextState);
								// Keyboard navigation can unmount a focused field without a blur.
								// Publish its text now; commit one history step when editing ends.
								publishEdit(
									combineMarkdownFrontMatter(frontMatter, partsRef.current.body),
								);
							}}
							onChange={commitFrontMatter}
							hiddenKeys={fields?.keys}
						>
							{fields && frontMatterState.type !== "invalid"
								? fields.render(frontMatterState.properties, editFrontMatter, body)
								: null}
						</FilePropertiesPanel>
					))}
				{heading && frontMatterState.type !== "invalid" && (
					<div className="editorHeading">
						{heading(frontMatterState.properties, setProperties)}
					</div>
				)}
				<EditorContent editor={editor} />
				<VirtualCursor
					editor={editor}
					containerRef={editorRootRef}
					viewportRef={editorViewportRef}
					modeOverride={cursorModeOverride}
				/>
				{editable && (
					<>
						<LinkPopover
							editor={editor}
							containerRef={editorRootRef}
							viewportRef={editorViewportRef}
							wikiTargets={wikiTargets}
							onOpenExternalLink={onOpenExternalLink}
							onOpenWikiLink={onOpenWikiLink}
							onMessage={onMessage}
							onCursorModeChange={setCursorModeOverride}
						/>
						<SlashCommandMenu editor={editor} viewportRef={editorViewportRef} />
						<SelectionFormattingToolbar
							onAttach={
								onAttach && editor
									? () =>
											onAttach({
												kind: "selection",
												path,
												text: selectionToMarkdown(
													editor.state.selection,
												).trimEnd(),
												source: {
													from: editor.state.selection.from,
													to: editor.state.selection.to,
													text: editor.state.doc.textBetween(
														editor.state.selection.from,
														editor.state.selection.to,
														"\n",
													),
												},
											})
									: undefined
							}
							editor={editor}
							viewport={editorViewportEl}
						/>
						<FormatCommandMenu
							editor={editor}
							viewportRef={editorViewportRef}
						/>
						<EditorContextMenu
							editor={editor}
							host={{ ...contextMenu, onMessage }}
						/>
					</>
				)}
			</div>
			<FindBar editor={editor} request={findRequest} />
			<FormattingStatusBar
				editor={editor}
				scrollContainer={editorViewportEl}
				spellcheckStatus={spellcheckStatus}
			/>
		</div>
	);
}

function hasUploadImage(node: JSONContent): boolean {
	if (node.type === "image" && node.attrs?.uploadId) return true;
	return node.content?.some(hasUploadImage) ?? false;
}
