import { Loader2 } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export function Loader({ className, label = "Đang xử lý", ...props }: ComponentProps<"div"> & { label?: string }) {
  return (
    <div
      className={cn("flex items-center gap-2.5 text-sm text-muted-foreground", className)}
      role="status"
      aria-live="polite"
      {...props}
    >
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
