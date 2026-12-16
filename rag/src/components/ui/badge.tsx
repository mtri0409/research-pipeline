import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export function Badge({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium leading-5 text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
