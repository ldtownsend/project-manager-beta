import { useState, type ReactNode } from "react";

import { planParts } from "../lib/planText";
import { textDirection } from "../lib/textDirection";
import { cn } from "../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CopyButton } from "./CopyButton";
import { useChatUiText } from "../i18n";

const COLLAPSE_CHARACTERS = 900;
const COLLAPSE_LINES = 20;

/** A plan the agent proposes. A long one starts folded. The caller renders the Markdown. */
export function PlanCard({
  markdown,
  renderMarkdown,
}: {
  markdown: string;
  renderMarkdown: (markdown: string) => ReactNode;
}) {
  const t = useChatUiText();
  const [expanded, setExpanded] = useState(false);
  const { title, body } = planParts(markdown);
  const name = title ?? t("plan.untitled");
  const canCollapse =
    markdown.length > COLLAPSE_CHARACTERS || markdown.split(/\r\n?|\n/).length > COLLAPSE_LINES;
  const collapsed = canCollapse && !expanded;
  return (
    <div
      role="group"
      aria-label={t("plan.label", { title: name })}
      className="rounded-2xl border border-border/80 bg-card/70 p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant="secondary">{t("plan.badge")}</Badge>
          <h3 className="truncate text-sm font-medium text-foreground" dir={textDirection(name)}>
            {name}
          </h3>
        </div>
        <CopyButton text={markdown} label={t("plan.copy")} />
      </div>
      {body ? (
        <div className={cn("relative mt-3", collapsed && "max-h-104 overflow-hidden")}>
          {renderMarkdown(body)}
          {collapsed ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-linear-to-t from-card/95 via-card/80 to-transparent" />
          ) : null}
        </div>
      ) : null}
      {canCollapse ? (
        <div className="mt-3 flex justify-center">
          <Button
            size="sm"
            variant="outline"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? t("plan.collapse") : t("plan.expand")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
