import type { ReactNode } from "react";
import { MingcuteRightLine } from "../icons.js";
import { cn } from "../lib/utils";
import type { FrontMatterState } from "./FilePropertiesPanel";

/**
 * Not in Hubble: the properties panel folded to one line, which opens it. While
 * folded, the line shows `summary` when given (the app's own pills for a Work
 * Item), else how many properties there are.
 */
export function PropertiesDisclosure({
	state,
	open,
	onToggle,
	summary,
	children,
}: {
	state: FrontMatterState;
	open: boolean;
	onToggle: () => void;
	summary?: ReactNode;
	children: ReactNode;
}) {
	const count = state.type === "invalid" ? null : state.properties.length;
	const countLabel =
		count === null
			? "can't be read"
			: count === 0
				? "none"
				: `${count} ${count === 1 ? "property" : "properties"}`;
	return (
		<div className="editorPropertiesDisclosure">
			<button
				type="button"
				aria-label="Properties"
				aria-expanded={open}
				className="flex min-h-7 w-full min-w-0 items-center gap-1.5 text-left text-muted-foreground text-xs hover:text-foreground"
				onClick={onToggle}
			>
				<MingcuteRightLine
					className={cn(
						"size-3.5 shrink-0 transition-transform",
						open && "rotate-90",
					)}
				/>
				{open || !summary ? (
					<span className="flex items-center gap-1.5">
						<span>Properties</span>
						{!open && <span className="opacity-70">{countLabel}</span>}
					</span>
				) : (
					summary
				)}
			</button>
			{open && children}
		</div>
	);
}
