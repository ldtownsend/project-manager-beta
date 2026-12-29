import {
  BotIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  EyeIcon,
  GlobeIcon,
  HammerIcon,
  SearchIcon,
  SquarePenIcon,
  TerminalIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { CopyButton } from "./CopyButton";
import { WorkLogDetails, WorkLogRow } from "./WorkLog";
import { useChatUiText } from "../i18n";

/** A message the user sent. Pinned, it is cut short to a button that goes back to it. */
export function UserMessageRow({
  text,
  images,
  pinned = false,
  onJump,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  text: string;
  images?: ReactNode;
  pinned?: boolean;
  onJump?: (() => void) | undefined;
}) {
  const t = useChatUiText();
  return (
    <div
      className={cn(
        "flex w-full flex-col items-start gap-2 rounded-2xl bg-message text-sm leading-relaxed text-message-foreground",
        !pinned && "px-3.5 py-2",
        className,
      )}
      {...props}
    >
      {!pinned && images}
      {text && pinned ? (
        <button
          type="button"
          title={t("jumpToMessage")}
          className="line-clamp-3 w-full cursor-pointer rounded-2xl px-3.5 py-2 text-left whitespace-pre-wrap wrap-anywhere hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          onClick={onJump}
        >
          {text}
        </button>
      ) : text ? (
        <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>
      ) : null}
    </div>
  );
}

/** A reply. `children` is its rendered Markdown; `copyText`, once it is whole, what Copy takes. */
export function AssistantMessageRow({
  copyText,
  children,
  ...props
}: ComponentProps<"div"> & { copyText?: string | undefined }) {
  const t = useChatUiText();
  return (
    <div className="group/assistant relative min-w-0 px-1 py-0.5 text-sm leading-relaxed" {...props}>
      {children}
      {copyText?.trim() ? (
        <div className="pointer-events-none absolute top-full right-0 z-1 -mt-1 opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/assistant:pointer-events-auto group-hover/assistant:opacity-100">
          <CopyButton text={copyText} label={t("copyReply")} />
        </div>
      ) : null}
    </div>
  );
}

export type ToolKind = "command" | "read" | "edit" | "search" | "web" | "agent" | "other";

const TOOL_ICONS: Record<ToolKind, LucideIcon> = {
  command: TerminalIcon,
  read: EyeIcon,
  edit: SquarePenIcon,
  search: SearchIcon,
  web: GlobeIcon,
  agent: BotIcon,
  other: HammerIcon,
};

/**
 * A tool call: its name and what it is about, opening to `details`. `beside` holds links after the
 * label; `children` always show under the row.
 */
export function ToolCallRow({
  kind,
  name,
  summary,
  beside,
  trailing,
  status,
  details,
  children,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style" | "onClick"> & {
  kind: ToolKind;
  name: string;
  summary?: string | undefined;
  beside?: ReactNode;
  trailing?: ReactNode;
  status: "running" | "done" | "failed";
  details: ReactNode;
}) {
  const t = useChatUiText();
  const [open, setOpen] = useState(false);
  const Icon = status === "failed" ? CircleAlertIcon : TOOL_ICONS[kind];
  const toggle = {
    role: "button" as const,
    tabIndex: 0,
    "aria-label": [name, summary].filter(Boolean).join(" "),
    "aria-expanded": open,
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " "))
        return;
      event.preventDefault();
      setOpen(!open);
    },
  };
  return (
    <WorkLogRow
      role="group"
      aria-label={name}
      {...props}
      onClick={(event) => {
        // A click on a link opens what it names, not the row.
        if (event.target instanceof Element && event.target.closest("a")) return;
        setOpen(!open);
      }}
      toggle={toggle}
      icon={
        <Icon
          aria-hidden
          className={cn(
            "size-4 stroke-2",
            status === "failed" ? "text-destructive/70" : "text-icon-muted opacity-70",
            status === "running" && "motion-safe:animate-pulse",
          )}
        />
      }
      label={
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-foreground/80">{name}</span>
          {summary ? <span className="truncate font-mono text-xs">{summary}</span> : null}
        </span>
      }
      beside={beside}
      trailing={
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          {trailing}
          {status === "failed" ? (
            <span className="text-destructive-foreground">{t("toolFailed")}</span>
          ) : null}
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3 text-icon-muted opacity-0 transition-[rotate,opacity] group-hover/timeline-row:opacity-70 group-focus-within/timeline-row:opacity-70",
              open && "rotate-90 opacity-70",
            )}
          />
        </span>
      }
    >
      {children ? <WorkLogDetails kind="compact-panel">{children}</WorkLogDetails> : null}
      {open ? <WorkLogDetails kind="panel">{details}</WorkLogDetails> : null}
    </WorkLogRow>
  );
}
