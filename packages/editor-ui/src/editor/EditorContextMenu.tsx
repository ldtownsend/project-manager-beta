import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
	Fragment,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useCommandBindings } from "../commands/react.js";
import { useEventListener } from "../core/events.js";
import { formatCommandShortcut } from "../lib/shortcut";
import { cn } from "../lib/utils";
import {
	type EditorMenuAction,
	type EditorMenuHost,
	type EditorMenuItem,
	editorMenuContext,
	editorMenuGroups,
} from "./editorMenuModel";

type Opened = { x: number; y: number; groups: EditorMenuItem[][] };

/**
 * The editor's right-click menu (Work Item 217), drawn in place of
 * Chromium's: its entries come from `editorMenuGroups`. A right-click outside
 * the selection first puts the caret where it landed, as Obsidian does, so
 * the entries act on what was clicked.
 */
export function EditorContextMenu({
	editor,
	host,
}: {
	editor: Editor | null;
	host: EditorMenuHost;
}) {
	const [opened, setOpened] = useState<Opened | null>(null);

	useEventListener(
		editor ? editor.view.dom : null,
		"contextmenu",
		(event: MouseEvent) => {
			if (!editor || !editor.isEditable) return;
			event.preventDefault();
			const { selection } = editor.state;
			const at = editor.view.posAtCoords({
				left: event.clientX,
				top: event.clientY,
			});
			if (at && (selection.empty || at.pos < selection.from || at.pos > selection.to)) {
				editor.view.dispatch(
					editor.state.tr.setSelection(
						TextSelection.near(editor.state.doc.resolve(at.pos)),
					),
				);
			}
			editor.commands.freezeSelection();
			setOpened({
				x: event.clientX,
				y: event.clientY,
				groups: editorMenuGroups(editorMenuContext(editor), host),
			});
		},
	);

	if (!editor || !opened) return null;
	const close = (refocus = false) => {
		setOpened(null);
		if (editor.isDestroyed) return;
		editor.commands.clearFrozenSelection();
		if (refocus) editor.commands.focus(undefined, { scrollIntoView: false });
	};
	return (
		<MenuList
			label="Editor actions"
			at={opened}
			groups={opened.groups}
			onClose={close}
			onDone={() => close()}
			autoFocus
		/>
	);
}

/**
 * One list of entries, the menu or one of its submenus. A submenu opens
 * beside its entry on hover or →, and ← or Escape goes back to its parent.
 */
function MenuList({
	label,
	at,
	groups,
	onClose,
	onDone,
	autoFocus,
	beside,
}: {
	label: string;
	at: { x: number; y: number };
	groups: EditorMenuItem[][];
	/**
	 * Escape (or ← in a submenu), a click elsewhere or the window losing
	 * focus; `refocus` for a key, which gives the editor its focus back.
	 */
	onClose: (refocus?: boolean) => void;
	/** An entry ran: the whole menu closes. */
	onDone: () => void;
	autoFocus?: boolean;
	/** A submenu's entry: the list opens to its right, or its left where the window ends. */
	beside?: DOMRect;
}) {
	const box = useRef<HTMLDivElement>(null);
	const bindings = useCommandBindings();
	const [position, setPosition] = useState({ left: at.x, top: at.y });
	const [open, setOpen] = useState<{ id: string; rect: DOMRect; focus: boolean } | null>(
		null,
	);

	// Kept inside the window, so a right-click near its edge still shows the whole menu.
	useLayoutEffect(() => {
		const menu = box.current!.getBoundingClientRect();
		const left =
			beside && beside.right + menu.width > window.innerWidth
				? beside.left - menu.width
				: at.x;
		setPosition({
			left: Math.max(0, Math.min(left, window.innerWidth - menu.width)),
			top: Math.max(0, Math.min(at.y, window.innerHeight - menu.height)),
		});
		if (autoFocus)
			box.current!.querySelector<HTMLButtonElement>("button:enabled")?.focus();
	}, [at.x, at.y, autoFocus, beside]);

	useEffect(() => {
		if (beside) return;
		const away = () => onClose();
		window.addEventListener("pointerdown", away);
		window.addEventListener("blur", away);
		return () => {
			window.removeEventListener("pointerdown", away);
			window.removeEventListener("blur", away);
		};
	}, [beside, onClose]);

	const step = (by: number) => {
		const entries = [
			...box.current!.querySelectorAll<HTMLButtonElement>(
				":scope > [role=group] > button:enabled",
			),
		];
		const now = entries.indexOf(document.activeElement as HTMLButtonElement);
		entries[(now + by + entries.length) % entries.length]?.focus();
	};

	const run = (item: EditorMenuAction) => {
		onDone();
		void item.run();
	};

	return createPortal(
		<div
			ref={box}
			role="menu"
			aria-label={label}
			className="fixed z-50 min-w-52 rounded-[var(--radius-popover)] border border-border bg-popover py-1 text-[13px] text-popover-foreground shadow-overlay"
			style={position}
			onPointerDown={(event) => event.stopPropagation()}
			onContextMenu={(event) => event.preventDefault()}
			onKeyDown={(event) => {
				if (event.target instanceof Element && !box.current!.contains(event.target))
					return;
				if (event.key === "Escape" || (beside && event.key === "ArrowLeft"))
					onClose(true);
				else if (event.key === "ArrowDown") step(1);
				else if (event.key === "ArrowUp") step(-1);
				else return;
				event.preventDefault();
				event.stopPropagation();
			}}
		>
			{groups.map((group, i) => (
				<Fragment key={group[0]!.id}>
					{i > 0 && <div role="separator" className="my-1 border-t border-border" />}
					<div role="group">
						{group.map((item) => {
							const shortcut =
								item.kind === "action" && item.shortcut
									? formatCommandShortcut(item.shortcut, bindings)
									: null;
							const submenuOpen = item.kind === "submenu" && open?.id === item.id;
							return (
								<Fragment key={item.id}>
									<button
										type="button"
										role={
											item.kind === "action" && item.checked !== undefined
												? "menuitemcheckbox"
												: "menuitem"
										}
										aria-checked={
											item.kind === "action" ? item.checked : undefined
										}
										aria-haspopup={item.kind === "submenu" ? "menu" : undefined}
										aria-expanded={item.kind === "submenu" ? submenuOpen : undefined}
										disabled={item.kind === "action" && item.disabled}
										className={cn(
											"flex w-full cursor-default items-center gap-3 px-3 py-0.5 text-start outline-none",
											"hover:bg-accent focus:bg-accent disabled:bg-transparent disabled:opacity-50",
											submenuOpen && "bg-accent",
										)}
										onPointerEnter={(event) => {
											if (item.kind === "submenu")
												setOpen({
													id: item.id,
													rect: event.currentTarget.getBoundingClientRect(),
													focus: false,
												});
											else setOpen(null);
										}}
										onKeyDown={(event) => {
											if (item.kind !== "submenu" || event.key !== "ArrowRight")
												return;
											event.preventDefault();
											event.stopPropagation();
											setOpen({
												id: item.id,
												rect: event.currentTarget.getBoundingClientRect(),
												focus: true,
											});
										}}
										onClick={(event) => {
											if (item.kind === "action") run(item);
											else
												setOpen({
													id: item.id,
													rect: event.currentTarget.getBoundingClientRect(),
													focus: true,
												});
										}}
									>
										<span className="w-3 shrink-0 text-center" aria-hidden="true">
											{item.kind === "action" && item.checked ? "✓" : ""}
										</span>
										<span className="flex-1">{item.label}</span>
										{shortcut && (
											<span className="text-[11px] text-muted-foreground" aria-hidden="true">
												{shortcut}
											</span>
										)}
										{item.kind === "submenu" && (
											<span className="text-muted-foreground" aria-hidden="true">
												›
											</span>
										)}
									</button>
									{submenuOpen && open && (
										<MenuList
											label={item.label}
											at={{ x: open.rect.right, y: open.rect.top - 4 }}
											beside={open.rect}
											groups={[item.items]}
											autoFocus={open.focus}
											onClose={() => {
												setOpen(null);
												box.current
													?.querySelector<HTMLButtonElement>(
														`[aria-haspopup][aria-expanded=true]`,
													)
													?.focus();
											}}
											onDone={onDone}
										/>
									)}
								</Fragment>
							);
						})}
					</div>
				</Fragment>
			))}
		</div>,
		document.body,
	);
}
