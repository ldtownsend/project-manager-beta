import { TriangleAlertIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";

/** One answer a request offers. `decision` is what the caller sends back for it. */
export interface ApprovalOption<Decision extends string = string> {
  readonly decision: Decision;
  readonly label: string;
  /** A key that also gives this answer, shown beside it; the caller handles the key. */
  readonly shortcut?: string;
  readonly warning?: string;
}

/** The answers to an approval, the first one leading. Only what the request offers is here. */
export function ApprovalActions<Decision extends string>({
  options,
  disabled = false,
  onAnswer,
}: {
  options: ReadonlyArray<ApprovalOption<Decision>>;
  disabled?: boolean;
  onAnswer: (decision: Decision) => void;
}) {
  return options.map((option, index) => (
    <Button
      key={option.decision}
      data-approval-answer={option.decision}
      disabled={disabled}
      aria-description={option.warning}
      aria-keyshortcuts={option.shortcut}
      title={option.warning}
      size="sm-multiline"
      variant={index === 0 ? "default" : "outline"}
      onClick={() => onAnswer(option.decision)}
    >
      {option.warning ? <TriangleAlertIcon aria-hidden className="size-3 shrink-0" /> : null}
      <span>{option.label}</span>
      {option.shortcut ? (
        <Kbd aria-hidden className="h-4 min-w-4 bg-current/10 text-current opacity-70">
          {option.shortcut}
        </Kbd>
      ) : null}
    </Button>
  ));
}
