import { Dialog } from "@base-ui/react/dialog";
import { useEventListener } from "../core/events.js";
import { Command } from "cmdk";
import { keymatch } from "keymatch";
import { useRef, useState } from "react";
import {
	MingcuteCornerDownLeftLine,
	MingcuteFileLine,
	MingcuteSearch2Line,
} from "../icons.js";
import {
	type MatchRange,
	matchRanges,
	scorePath,
	scoreText,
} from "../lib/fuzzy";
import {
	COMMAND_PREFIX,
	groupCommands,
	isCommandQuery,
	OPEN_COMMAND_PALETTE_EVENT,
	type PaletteCommand,
	rankCommands,
	rankSearchCommands,
	stripCommandPrefix,
} from "../lib/paletteCommand";
import { formatShortcut } from "../lib/shortcut";

const SEARCH_DEBOUNCE_MS = 150;
const MIN_CONTENT_QUERY_LENGTH = 3;
const MAX_NAME_RESULTS = 50;
const MAX_RECENT_FILES = 20;

export type PaletteFile = {
	path: string;
	relativePath: string;
	modifiedAt: number;
	/** Shown and matched in place of the file name, e.g. a Work Item's `#42 Title`. */
	label?: string;
};

export type PaletteContentMatch = {
	line: number;
	excerpt: string;
	matchStart: number;
	matchEnd: number;
	/** A canvas match: the text element it is in. */
	elementId?: string;
};

/** How a pick opens: at a content match, and beside the current tab with ⌘ or Ctrl held. */
export type PaletteSelection = {
	match?: PaletteContentMatch;
	/** The query the match was found for. */
	query: string;
	toSide: boolean;
};

export type PaletteFileMatches = {
	path: string;
	matches: PaletteContentMatch[];
};

export type PaletteContentResult = {
	results: PaletteFileMatches[];
	truncated: boolean;
};

/**
 * Something to do with the query itself, not a file it names, such as opening
 * a typed web address. Listed after the name matches, so a file whose name
 * reads like one still comes first.
 */
export type PaletteAction = {
	id: string;
	group: string;
	label: string;
	/** Shown after the label, e.g. the address that opens. */
	detail?: string;
	run: (selection: { toSide: boolean }) => void;
};

export type GlobalSearchPaletteProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	files: PaletteFile[];
	onSelectFile: (path: string, selection: PaletteSelection) => void;
	pinnedCommandIds?: string[];
	searchContents: (query: string) => Promise<PaletteContentResult>;
	commands?: PaletteCommand[];
	recentCommandIds?: string[];
	onRunCommand?: (id: string) => void;
	/** What the palette offers to do with what was typed. */
	queryActions?: (query: string) => PaletteAction[];
};

function Highlight({ text, ranges }: { text: string; ranges: MatchRange[] }) {
	if (ranges.length === 0) return <>{text}</>;
	const parts: React.ReactNode[] = [];
	let cursor = 0;
	for (const [start, end] of ranges) {
		if (start > cursor) parts.push(text.slice(cursor, start));
		parts.push(
			<mark
				key={`${start}-${end}`}
				className="rounded-xs bg-selected/30 font-semibold text-foreground"
			>
				{text.slice(start, end)}
			</mark>,
		);
		cursor = end;
	}
	if (cursor < text.length) parts.push(text.slice(cursor));
	return <>{parts}</>;
}

function fileName(relativePath: string) {
	const slash = relativePath.lastIndexOf("/");
	return slash === -1 ? relativePath : relativePath.slice(slash + 1);
}

function folderPath(relativePath: string) {
	const slash = relativePath.lastIndexOf("/");
	return slash === -1 ? "" : relativePath.slice(0, slash);
}

function getNameResults(files: PaletteFile[], query: string) {
	if (query.trim() === "") {
		return [...files]
			.sort((a, b) => b.modifiedAt - a.modifiedAt)
			.slice(0, MAX_RECENT_FILES);
	}
	return files
		.map((file) => ({ file, score: scoreFile(query, file) }))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score || b.file.modifiedAt - a.file.modifiedAt)
		.slice(0, MAX_NAME_RESULTS)
		.map((entry) => entry.file);
}

function scoreFile(query: string, file: PaletteFile) {
	const path = scorePath(query, file.relativePath);
	return file.label ? Math.max(path, scoreText(query, file.label)) : path;
}

/** Track the active content search for the lifetime of the search popup. */
function createContentSearch() {
	let timer: number | null = null;
	let version = 0;
	const cancel = () => {
		if (timer !== null) window.clearTimeout(timer);
		timer = null;
		version++;
	};
	return {
		cancel,
		attachPopup: (popup: HTMLDivElement | null) => (popup ? cancel : undefined),
		schedule: (
			query: string,
			run: GlobalSearchPaletteProps["searchContents"],
			publish: (result: PaletteContentResult | null) => void,
		) => {
			const request = version;
			timer = window.setTimeout(async () => {
				timer = null;
				let result: PaletteContentResult | null = null;
				try {
					result = await run(query);
				} catch {
					// The filename results can still be used if content search fails.
				}
				if (version === request) publish(result);
			}, SEARCH_DEBOUNCE_MS);
		},
	};
}

async function runPaletteCommand(command: PaletteCommand) {
	try {
		await command.run();
		return true;
	} catch (error) {
		console.error(`Failed to run command "${command.label}":`, error);
		return false;
	}
}

function GlobalSearchPalette({
	open,
	onOpenChange,
	files,
	onSelectFile,
	pinnedCommandIds = [],
	searchContents,
	commands = [],
	recentCommandIds = [],
	onRunCommand,
	queryActions,
}: GlobalSearchPaletteProps) {
	const [query, setQuery] = useState("");
	// The slash renders as a chip, so it is not part of the query.
	const [commandMode, setCommandMode] = useState(false);
	const inputRef = useRef<HTMLInputElement | null>(null);
	/** Whether ⌘ or Ctrl was held on the click or Enter that picked a result. */
	const toSide = useRef(false);
	const fileQuery = commandMode ? "" : query;
	const nameResults = commandMode ? [] : getNameResults(files, fileQuery);
	const [contentSearch] = useState(createContentSearch);
	const latestSearch = useRef(searchContents);
	const [response, setResponse] = useState<{
		query: string;
		result: PaletteContentResult | null;
	} | null>(null);
	const enabled =
		open && !commandMode && query.trim().length >= MIN_CONTENT_QUERY_LENGTH;
	const currentResponse =
		enabled && response?.query === query ? response : null;
	const result = currentResponse?.result;
	const searching = enabled && currentResponse === null;

	const attachInput = (input: HTMLInputElement | null) => {
		inputRef.current = input;
		latestSearch.current = searchContents;
	};

	const scheduleSearch = (next: string) => {
		contentSearch.cancel();
		setResponse(null);
		if (!open || commandMode || next.trim().length < MIN_CONTENT_QUERY_LENGTH)
			return;
		contentSearch.schedule(
			next,
			(nextQuery) => latestSearch.current(nextQuery),
			(result) => setResponse({ query: next, result }),
		);
	};

	const rankedCommands = commandMode
		? rankCommands(query, commands, recentCommandIds)
		: rankSearchCommands(query, commands, recentCommandIds);
	const commandResults = commandMode ? groupCommands(rankedCommands) : [];
	const pinnedCommands = commands.filter((command) =>
		pinnedCommandIds.includes(command.id),
	);
	const searchCommandResults = commandMode
		? []
		: [
				...pinnedCommands,
				...rankedCommands.filter(
					(command) => !pinnedCommandIds.includes(command.id),
				),
			];

	const changeQuery = (next: string) => {
		if (!commandMode && isCommandQuery(next)) {
			contentSearch.cancel();
			setCommandMode(true);
			setQuery(stripCommandPrefix(next));
			return;
		}
		if (next === query) return;
		setQuery(next);
		scheduleSearch(next);
	};

	const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		toSide.current = event.metaKey || event.ctrlKey;
		if (event.key === "Backspace" && commandMode && query === "") {
			event.preventDefault();
			setCommandMode(false);
			return;
		}

		if (
			commands.some(
				(command) =>
					command.globalShortcut &&
					command.binding &&
					keymatch(event.nativeEvent, command.binding),
			)
		) {
			onOpenChange(false);
		}
	};

	const [previousOpen, setPreviousOpen] = useState(open);
	if (open !== previousOpen) {
		setPreviousOpen(open);
		if (!open) {
			setQuery("");
			setCommandMode(false);
			setResponse(null);
		}
	}

	useEventListener("window", OPEN_COMMAND_PALETTE_EVENT, () => {
		contentSearch.cancel();
		setQuery("");
		setCommandMode(true);
		onOpenChange(true);
	});

	const relativeByPath = new Map(
		files.map((file) => [file.path, file.relativePath]),
	);
	const labelByPath = new Map(files.map((file) => [file.path, file.label]));
	const namePaths = new Set(nameResults.map((file) => file.path));
	// A file that already matched by name appears once, in the name group.
	const contentResults = (result?.results ?? []).filter(
		(entry) => !namePaths.has(entry.path),
	);

	const select = (path: string, match?: PaletteContentMatch) => {
		onOpenChange(false);
		onSelectFile(path, { match, query, toSide: toSide.current });
		toSide.current = false;
	};

	// Close first so focus restoration cannot fight the command.
	const runCommand = async (command: PaletteCommand) => {
		onOpenChange(false);
		if (await runPaletteCommand(command)) {
			onRunCommand?.(command.id);
		}
	};

	const actionResults =
		commandMode || !queryActions ? [] : queryActions(query);
	const actionGroups = [
		...new Set(actionResults.map((action) => action.group)),
	].map((group) => ({
		group,
		actions: actionResults.filter((action) => action.group === group),
	}));
	const runAction = (action: PaletteAction) => {
		onOpenChange(false);
		action.run({ toSide: toSide.current });
		toSide.current = false;
	};

	const isEmptyQuery = fileQuery.trim() === "";
	const hasResults = commandMode
		? commandResults.length > 0
		: searchCommandResults.length > 0 ||
			nameResults.length > 0 ||
			actionResults.length > 0 ||
			contentResults.length > 0;
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				{/* base-ui keeps the popup mounted after close. Without
				    `data-[closed]:pointer-events-none` the invisible result list keeps
				    hit-testing, and a click in the middle of the editor silently opens
				    whichever file sat under the cursor. */}
				<Dialog.Backdrop className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[2px] opacity-100 transition-opacity duration-200 ease-snappy data-[closed]:pointer-events-none data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
				{/* `--popover` sits only 0.04 lightness above `--background` in dark
				    mode and `--shadow-overlay` is tuned for light backgrounds, so the
				    ring carries the elevation the shadow cannot.

				    `initialFocus` rather than `autoFocus` on the input: the popup stays
				    mounted after close, so `autoFocus` fires only on the first open and
				    a second Cmd+K would leave the caret in the editor. A manual focus()
				    call races base-ui's own focus management; this does not. */}
				<Dialog.Popup
					ref={open && !commandMode ? contentSearch.attachPopup : undefined}
					initialFocus={inputRef}
					className="fixed top-[12vh] left-1/2 z-50 flex max-h-[60vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 scale-100 flex-col overflow-hidden rounded-[var(--radius-popover)] bg-popover text-popover-foreground opacity-100 shadow-overlay ring-1 ring-black/10 outline-hidden transition-[translate,scale,opacity] duration-200 ease-snappy data-[closed]:pointer-events-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0 dark:ring-white/15"
				>
					<Dialog.Title className="sr-only">
						{commandMode ? "Run a command" : "Open anything"}
					</Dialog.Title>
					<Dialog.Description className="sr-only">
						{commandMode
							? "Run a command. Press Backspace on an empty query to open files instead."
							: "Open notes, canvases, Work Items, the Board and commands. Type a slash to browse all commands."}
					</Dialog.Description>
					<Command
						label={commandMode ? "Run a command" : "Open anything"}
						shouldFilter={false}
						loop
						className="flex min-h-0 flex-1 flex-col"
					>
						<div className="flex items-center gap-2.5 border-b border-border px-3.5">
							{commandMode ? (
								<span className="flex size-4 -translate-y-0.5 shrink-0 items-center justify-center text-[13px] text-muted-foreground leading-none">
									{COMMAND_PREFIX}
								</span>
							) : (
								<MingcuteSearch2Line className="size-4 shrink-0 text-muted-foreground" />
							)}
							<Command.Input
								ref={attachInput}
								value={query}
								onValueChange={changeQuery}
								onKeyDown={handleKeyDown}
								placeholder={
									commandMode ? "Run a command" : "Open anything"
								}
								className="h-12 w-full border-0 bg-transparent text-[13px] text-foreground outline-hidden placeholder:text-muted-foreground"
							/>
							{searching && (
								<span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
									Searching…
								</span>
							)}
						</div>

						<Command.List
							className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
							onPointerDown={(event) => {
								toSide.current = event.metaKey || event.ctrlKey;
							}}
							// Not in Hubble: a click would focus the list, which keeps focus
							// after the popup closes, so the next open leaves the caret out
							// of the input. Keep focus in the input instead.
							onMouseDown={(event) => event.preventDefault()}
						>
							{!hasResults && !searching && (
								<div className="px-3 py-8 text-center text-xs text-muted-foreground">
									{commandMode
										? "No commands"
										: isEmptyQuery
											? "No files yet"
											: "No matches"}
								</div>
							)}

							{commandMode &&
								commandResults.map(({ group, commands: groupItems }) => (
									<ResultGroup key={group} heading={group}>
										{groupItems.map((command) => (
											<Command.Item
												key={command.id}
												value={`command:${command.id}`}
												onSelect={() => void runCommand(command)}
												className={ROW_CLASS}
											>
												<CommandRow
													command={command}
													query={stripCommandPrefix(query)}
												/>
											</Command.Item>
										))}
									</ResultGroup>
								))}

							{!commandMode && searchCommandResults.length > 0 && (
								<ResultGroup heading="Commands">
									{searchCommandResults.map((command) => (
										<Command.Item
											key={command.id}
											value={`command:${command.id}`}
											onSelect={() => void runCommand(command)}
											className={ROW_CLASS}
										>
											<CommandRow command={command} query={query} />
										</Command.Item>
									))}
								</ResultGroup>
							)}

							{!commandMode && nameResults.length > 0 && (
								<ResultGroup heading={isEmptyQuery ? "Recent" : "Files"}>
									{nameResults.map((file) => (
										<Command.Item
											key={file.path}
											value={`name:${file.path}`}
											onSelect={() => select(file.path)}
											className={ROW_CLASS}
										>
											<FileRow
												relativePath={file.relativePath}
												label={file.label}
												query={isEmptyQuery ? "" : query}
											/>
										</Command.Item>
									))}
								</ResultGroup>
							)}

							{actionGroups.map(({ group, actions }) => (
								<ResultGroup key={group} heading={group}>
									{actions.map((action) => (
										<Command.Item
											key={action.id}
											value={`action:${action.id}`}
											onSelect={() => runAction(action)}
											className={ROW_CLASS}
										>
											<span className="flex min-w-0 items-center gap-2.5">
												<span className="shrink-0 text-[13px] text-foreground">
													{action.label}
												</span>
												{action.detail && (
													<span className="min-w-0 truncate text-[11px] text-muted-foreground">
														{action.detail}
													</span>
												)}
											</span>
										</Command.Item>
									))}
								</ResultGroup>
							))}

							{!commandMode && contentResults.length > 0 && (
								<ResultGroup heading="Content">
									{contentResults.map((entry) => {
										const relativePath =
											relativeByPath.get(entry.path) ?? entry.path;
										return (
											<Command.Item
												key={entry.path}
												value={`content:${entry.path}`}
												onSelect={() => select(entry.path, entry.matches[0])}
												className={ROW_CLASS}
											>
												<FileRow
													relativePath={relativePath}
													label={labelByPath.get(entry.path)}
													query=""
												/>
												<div className="mt-1 flex flex-col gap-0.5 ps-[calc(0.875rem+0.625rem)]">
													{entry.matches.map((match) => (
														<span
															key={`${entry.path}:${match.line}`}
															className="block truncate text-[11px] leading-4 text-muted-foreground"
														>
															<Highlight
																text={match.excerpt}
																ranges={[[match.matchStart, match.matchEnd]]}
															/>
														</span>
													))}
												</div>
											</Command.Item>
										);
									})}
								</ResultGroup>
							)}

							{result?.truncated && (
								<p className="m-0 px-3 py-2 text-[11px] text-muted-foreground">
									Some content matches aren't shown. Narrow your search.
								</p>
							)}
						</Command.List>

						<div className="flex shrink-0 items-center gap-3 border-t border-border px-3.5 py-2 text-[11px] text-muted-foreground">
							<span className="flex items-center gap-3">
								<Legend keys="↑↓">Navigate</Legend>
								<Legend
									icon={<MingcuteCornerDownLeftLine className="size-3" />}
								>
									{commandMode ? "Run" : "Open"}
								</Legend>
								<Legend keys="esc">Close</Legend>
							</span>
							{commands.length > 0 && (commandMode || query === "") && (
								<span className="ms-auto flex items-center gap-1.5">
									<kbd className="flex h-4 min-w-4 items-center justify-center rounded-[var(--radius-inner)] border border-border px-1 font-sans text-[10px] leading-none text-muted-foreground">
										{commandMode ? formatShortcut("Backspace") : COMMAND_PREFIX}
									</kbd>
									{commandMode ? "Open files" : "All commands"}
								</span>
							)}
						</div>
					</Command>
				</Dialog.Popup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}

const ROW_CLASS =
	"flex cursor-pointer flex-col rounded-[var(--radius-row)] px-2.5 py-1.5 outline-hidden select-none data-[selected=true]:bg-accent data-[selected=true]:text-foreground";

function ResultGroup({
	heading,
	children,
}: {
	heading: string;
	children: React.ReactNode;
}) {
	return (
		<Command.Group
			heading={heading}
			className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-1.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
		>
			{children}
		</Command.Group>
	);
}

/** File name with its folder trailing, matched characters emphasized. */
function FileRow({
	relativePath,
	label,
	query,
}: {
	relativePath: string;
	label?: string;
	query: string;
}) {
	const name = label ?? fileName(relativePath);
	const folder = folderPath(relativePath);
	const nameRanges = query ? matchRanges(query, name) : [];
	// A file can rank purely on its folder ("me" finding meetings/retro.md). With
	// nothing emphasized such a row reads as a false positive, so when the name
	// holds no match, show where in the folder the query actually landed.
	const folderRanges =
		query && folder && nameRanges.length === 0
			? matchRanges(query, folder)
			: [];

	return (
		<span className="flex min-w-0 items-center gap-2.5">
			<MingcuteFileLine className="size-3.5 shrink-0 text-muted-foreground" />
			<span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
				<Highlight text={name} ranges={nameRanges} />
			</span>
			{folder && (
				<span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">
					<Highlight text={folder} ranges={folderRanges} />
				</span>
			)}
		</span>
	);
}

function CommandRow({
	command,
	query,
}: {
	command: PaletteCommand;
	query: string;
}) {
	const ranges = query ? matchRanges(query, command.label) : [];

	return (
		<span className="flex min-w-0 items-center gap-2.5">
			<span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
				<Highlight text={command.label} ranges={ranges} />
			</span>
			{command.shortcut && (
				<kbd className="shrink-0 rounded-[var(--radius-inner)] border border-border px-1.5 py-0.5 font-sans text-[10px] leading-none text-muted-foreground">
					{command.shortcut}
				</kbd>
			)}
		</span>
	);
}

function Legend({
	keys,
	icon,
	children,
}: {
	keys?: string;
	icon?: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<span className="flex items-center gap-1">
			<kbd className="flex h-4 min-w-4 items-center justify-center rounded-[var(--radius-inner)] border border-border px-1 font-sans text-[10px] leading-none text-muted-foreground">
				{icon ?? keys}
			</kbd>
			{children}
		</span>
	);
}

export { GlobalSearchPalette };
