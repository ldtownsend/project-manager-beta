import { ShieldIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "../lib/utils";

/** A pending approval as one card: what is asked, the request itself (`children`), then the answers. */
export function ApprovalCard({
  title,
  reason,
  actions,
  className,
  children,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  title: string;
  reason?: string | undefined;
  actions: ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-label={title}
      className={cn("flex min-w-0 flex-col gap-2.5 p-3 text-xs", className)}
      {...props}
    >
      <div className="flex min-w-0 items-start gap-2">
        <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <span className="min-w-0 text-sm font-medium text-foreground wrap-anywhere">{title}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background px-2.5 py-2">
        {children}
      </div>
      {reason ? (
        <p className="text-muted-foreground select-text wrap-anywhere">{reason}</p>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">{actions}</div>
    </div>
  );
}
