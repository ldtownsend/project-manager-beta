export type CommandContext = {
	/** How many tab groups the window has. */
	groupCount?: number;
};

export type CommandDefinition = {
	/** Null leaves the command unbound until the user assigns a shortcut. */
	defaultBinding: string | null;
	label: string;
	isEnabled: (context: CommandContext) => boolean;
	/** This command may share its binding with the named command. */
	allowConflictWith?: string;
};

const always = () => true;

// The renderer's platform; Node (unit tests) has a navigator too, with its own.
const onMac =
	typeof navigator !== "undefined" &&
	/mac/i.test(navigator.platform ?? "");
const hasGroups = (count: number) => (context: CommandContext) =>
	(context.groupCount ?? 0) >= count;

// The app's single list of commands. Hubble's own commands were removed when
// this file was copied; the entries below are the project's (see #12, #29 and #30).
// Context-sensitive structural keys (Enter, Tab, Escape and the editor's own
// key handling), OS zoom conventions, and Electron roles remain fixed at their
// execution sites rather than becoming named commands.
export const commandRegistry = {
	"app.new-tab": {
		defaultBinding: "CmdOrCtrl+T",
		label: "New Tab",
		isEnabled: always,
	},
	// Closes the active tab, or the window when no tab is open.
	"app.close-tab": {
		defaultBinding: "CmdOrCtrl+W",
		label: "Close Tab",
		isEnabled: always,
	},
	// Ctrl on every platform, as in VS Code and browsers. They step through
	// every tab in the window, group by group, and wrap at its ends.
	"app.next-tab": {
		defaultBinding: "Ctrl+PageDown",
		label: "Next Tab",
		isEnabled: always,
	},
	"app.previous-tab": {
		defaultBinding: "Ctrl+PageUp",
		label: "Previous Tab",
		isEnabled: always,
	},
	"app.split-right": {
		defaultBinding: "CmdOrCtrl+\\",
		label: "Split Right",
		isEnabled: always,
	},
	"app.split-down": {
		defaultBinding: "CmdOrCtrl+Shift+\\",
		label: "Split Down",
		isEnabled: always,
	},
	"app.focus-group-1": {
		defaultBinding: "CmdOrCtrl+1",
		label: "Focus Tab Group 1",
		isEnabled: hasGroups(1),
	},
	"app.focus-group-2": {
		defaultBinding: "CmdOrCtrl+2",
		label: "Focus Tab Group 2",
		isEnabled: hasGroups(2),
	},
	"app.focus-group-3": {
		defaultBinding: "CmdOrCtrl+3",
		label: "Focus Tab Group 3",
		isEnabled: hasGroups(3),
	},
	"app.focus-group-4": {
		defaultBinding: "CmdOrCtrl+4",
		label: "Focus Tab Group 4",
		isEnabled: hasGroups(4),
	},
	"app.new-chat": {
		defaultBinding: "CmdOrCtrl+Shift+N",
		label: "New Chat",
		isEnabled: always,
	},
	// In a Note, Repo file or Work Item: a new Chat with the selection as its
	// Context chip (Work Item 216). Off without a selection.
	"app.new-chat-with-selection": {
		defaultBinding: "CmdOrCtrl+Shift+L",
		label: "New Chat with Selection",
		isEnabled: always,
	},
	// Goes to the Chat used last, opening one when none is open.
	"app.last-chat": {
		defaultBinding: "CmdOrCtrl+J",
		label: "Go to Last Chat",
		isEnabled: always,
	},
	// Shares ⌘B with Bold: a note's editor takes the key first and marks it
	// handled, so the Sidebar toggles only when a note doesn't have focus.
	"app.toggle-sidebar": {
		defaultBinding: "CmdOrCtrl+B",
		label: "Toggle Sidebar",
		isEnabled: always,
		allowConflictWith: "editor.bold",
	},
	"app.new-terminal": {
		defaultBinding: "CmdOrCtrl+Shift+`",
		label: "New Terminal",
		isEnabled: always,
	},
	// Goes to the Terminal used last, or opens one if none is open.
	"app.last-terminal": {
		defaultBinding: "CmdOrCtrl+`",
		label: "Go to Terminal",
		isEnabled: always,
	},
	// Opens anything by name (and commands, after "/"), with a few content matches (#48).
	"app.quick-open": {
		defaultBinding: "CmdOrCtrl+P",
		label: "Quick Open",
		isEnabled: always,
	},
	// Shows the Search view in the Sidebar, ready to type.
	"app.search": {
		defaultBinding: "CmdOrCtrl+Shift+F",
		label: "Search",
		isEnabled: always,
	},
	// Opens the window's Settings Tab, or goes to it (Work Item 157).
	"app.settings": {
		defaultBinding: "CmdOrCtrl+,",
		label: "Settings",
		isEnabled: always,
	},
	"app.save": {
		defaultBinding: "CmdOrCtrl+S",
		label: "Save",
		isEnabled: always,
	},
	// Reads the Note, Repo file or Work Item in the active tab aloud from the top (Work Item 148).
	"app.read-aloud": {
		defaultBinding: "CmdOrCtrl+Shift+U",
		label: "Read Aloud",
		isEnabled: always,
	},
	// Reads from the caret to the end, or only the selection when there is one (Work Item 149).
	"app.read-aloud-here": {
		defaultBinding: "CmdOrCtrl+Alt+U",
		label: "Read Aloud from Here",
		isEnabled: always,
	},
	// While something is being read aloud (Work Item 151): on to the next
	// sentence, and back to the start of this one, or to the one before when
	// pressed within its first two seconds. Off, and their keys left alone,
	// while nothing is being read.
	"app.read-aloud-next": {
		defaultBinding: "CmdOrCtrl+Alt+Right",
		label: "Read Aloud: Next Sentence",
		isEnabled: always,
	},
	"app.read-aloud-previous": {
		defaultBinding: "CmdOrCtrl+Alt+Left",
		label: "Read Aloud: Previous Sentence",
		isEnabled: always,
	},
	// Back and forward through the Work Items a tab has shown (Work Item 189),
	// on each platform's browser keys: ⌘[ and ⌘] on macOS, Alt+Left and
	// Alt+Right elsewhere. Neither moves the caret on its own platform, so they
	// work with the caret in the Work Item's text.
	"app.work-item-back": {
		defaultBinding: onMac ? "CmdOrCtrl+[" : "Alt+Left",
		label: "Work Item: Back",
		isEnabled: always,
	},
	"app.work-item-forward": {
		defaultBinding: onMac ? "CmdOrCtrl+]" : "Alt+Right",
		label: "Work Item: Forward",
		isEnabled: always,
	},
	// The rest are Hubble's editor commands, restored for the copied editor (#30).
	"app.find": {
		defaultBinding: "CmdOrCtrl+F",
		label: "Find",
		isEnabled: always,
	},
	"app.format-menu": {
		defaultBinding: "CmdOrCtrl+/",
		label: "Format",
		isEnabled: always,
	},
	"editor.link": {
		defaultBinding: "CmdOrCtrl+K",
		label: "Link",
		isEnabled: always,
	},
	"editor.strike": {
		defaultBinding: "CmdOrCtrl+Shift+X",
		label: "Strikethrough",
		isEnabled: always,
	},
	"editor.ordered-list": {
		defaultBinding: "CmdOrCtrl+Shift+7",
		label: "Numbered List",
		isEnabled: always,
	},
	"editor.bullet-list": {
		defaultBinding: "CmdOrCtrl+Shift+8",
		label: "Bulleted List",
		isEnabled: always,
	},
	"editor.task-list": {
		defaultBinding: "CmdOrCtrl+Shift+9",
		label: "To-do List",
		isEnabled: always,
	},
	"editor.bold": {
		defaultBinding: "CmdOrCtrl+B",
		label: "Bold",
		isEnabled: always,
		allowConflictWith: "app.toggle-sidebar",
	},
	"editor.italic": {
		defaultBinding: "CmdOrCtrl+I",
		label: "Italic",
		isEnabled: always,
	},
	"editor.code": {
		defaultBinding: "CmdOrCtrl+E",
		label: "Inline Code",
		isEnabled: always,
	},
	"editor.heading-1": {
		defaultBinding: "CmdOrCtrl+Alt+1",
		label: "Heading 1",
		isEnabled: always,
	},
	"editor.heading-2": {
		defaultBinding: "CmdOrCtrl+Alt+2",
		label: "Heading 2",
		isEnabled: always,
	},
	"editor.heading-3": {
		defaultBinding: "CmdOrCtrl+Alt+3",
		label: "Heading 3",
		isEnabled: always,
	},
	"editor.heading-4": {
		defaultBinding: "CmdOrCtrl+Alt+4",
		label: "Heading 4",
		isEnabled: always,
	},
	"editor.heading-5": {
		defaultBinding: "CmdOrCtrl+Alt+5",
		label: "Heading 5",
		isEnabled: always,
	},
	"editor.heading-6": {
		defaultBinding: "CmdOrCtrl+Alt+6",
		label: "Heading 6",
		isEnabled: always,
	},
	"editor.blockquote": {
		defaultBinding: "CmdOrCtrl+Shift+B",
		label: "Quote",
		isEnabled: always,
	},
} as const satisfies Record<string, CommandDefinition>;

export type CommandId = keyof typeof commandRegistry;
export type AppCommandId = Extract<CommandId, `app.${string}`>;
export type EditorCommandId = Extract<CommandId, `editor.${string}`>;
export type CommandBindings = Partial<Record<CommandId, string | null>>;

let commandBindings: CommandBindings = {};
const bindingListeners = new Set<() => void>();
const commandIds = Object.keys(commandRegistry) as CommandId[];
const bindingPartOrder = ["CmdOrCtrl", "Ctrl", "Alt", "Shift", "Super"];
const bindingParts = new Set(bindingPartOrder);

export function getCommand<Id extends CommandId>(id: Id) {
	return commandRegistry[id];
}

/**
 * Return the shortcut a command can use, or null if disabled or claimed by an
 * earlier command. Commands that name each other in allowConflictWith may share
 * a shortcut. Use resolveCommandBinding to read the assigned shortcut without
 * this conflict check.
 */
export function getCommandBinding(id: CommandId) {
	return getCommandBindingIn(id, commandBindings);
}

/**
 * `getCommandBinding` against the given overrides rather than the registry's
 * current ones. A component passes what `useCommandBindings` returns, so the
 * React Compiler sees the dependency and recomputes when shortcuts change;
 * reading the registry's own state in render is memoized away (Work Item 163).
 */
export function getCommandBindingIn(id: CommandId, bindings: CommandBindings) {
	const binding = resolveCommandBinding(id, bindings);
	if (!binding) return binding;
	const bindingKey = sortCommandBinding(binding);
	const command: CommandDefinition = commandRegistry[id];
	for (const commandId of commandIds) {
		if (commandId === id) return binding;
		const otherBinding = resolveCommandBinding(commandId, bindings);
		if (otherBinding && sortCommandBinding(otherBinding) === bindingKey) {
			const otherCommand: CommandDefinition = commandRegistry[commandId];
			if (
				command.allowConflictWith === commandId &&
				otherCommand.allowConflictWith === id
			)
				continue;
			return null;
		}
	}
	return binding;
}

export function resolveCommandBinding(
	id: CommandId,
	bindings: CommandBindings,
) {
	return bindings[id] === undefined
		? getCommand(id).defaultBinding
		: bindings[id];
}

export function findCommandBindingConflicts(
	id: CommandId,
	bindings: CommandBindings,
) {
	const binding = resolveCommandBinding(id, bindings);
	if (!binding) return [];
	const bindingKey = sortCommandBinding(binding);
	return commandIds.filter((commandId) => {
		if (commandId === id) return false;
		const otherBinding = resolveCommandBinding(commandId, bindings);
		return (
			otherBinding !== null && sortCommandBinding(otherBinding) === bindingKey
		);
	});
}

export function sortCommandBinding(binding: string) {
	const parts = binding.split("+");
	const modifiers = bindingPartOrder.filter((part) => parts.includes(part));
	const keys = parts.filter((part) => !bindingParts.has(part));
	return [...modifiers, ...keys].join("+");
}

export function isDefaultCommandBinding(id: CommandId, binding: string | null) {
	const defaultBinding: string | null = getCommand(id).defaultBinding;
	if (binding === null || defaultBinding === null) {
		return binding === defaultBinding;
	}
	return sortCommandBinding(binding) === sortCommandBinding(defaultBinding);
}

export function setCommandBindings(bindings: CommandBindings) {
	commandBindings = cleanCommandBindings(bindings);
	for (const listener of bindingListeners) listener();
}

export function getCommandBindings() {
	return commandBindings;
}

export function subscribeCommandBindings(listener: () => void) {
	bindingListeners.add(listener);
	return () => {
		bindingListeners.delete(listener);
	};
}

export function cleanCommandBindings(value: unknown): CommandBindings {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};

	const bindings: CommandBindings = {};
	for (const [id, binding] of Object.entries(value)) {
		if (!(id in commandRegistry)) continue;
		if (binding !== null && (typeof binding !== "string" || !binding)) continue;
		const commandId = id as CommandId;
		if (!isDefaultCommandBinding(commandId, binding)) {
			bindings[commandId] = binding;
		}
	}
	return bindings;
}

export function tiptapBinding(id: EditorCommandId) {
	const binding = getCommandBinding(id);
	return binding ? toTiptapBinding(binding) : null;
}

export function toTiptapBinding(binding: string) {
	return binding
		.replace("CmdOrCtrl", "Mod")
		.split("+")
		.map((part) => (/^[A-Z]$/.test(part) ? part.toLowerCase() : part))
		.join("-");
}
