import { ArrowUp, Loader2 } from "lucide-react";
import { useEffect, useRef, type ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export function PromptInput({ className, ...props }: ComponentProps<"form">) {
  return (
    <form
      className={cn(
        "flex w-full flex-col gap-2 rounded-xl border border-border bg-card p-2 shadow-sm transition-colors focus-within:border-ring",
        className,
      )}
      {...props}
    />
  );
}

export function PromptInputTextarea({ className, value, onChange, onKeyDown, ...props }: ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={onChange}
      className={cn(
        "max-h-40 min-h-11 w-full resize-none bg-transparent px-2 py-2 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground",
        className,
      )}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
        onKeyDown?.(event);
      }}
      {...props}
    />
  );
}

export function PromptInputFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex items-center justify-between gap-2 px-1 pb-1", className)} {...props} />;
}

export function PromptInputSubmit({
  className,
  status,
  disabled,
  ...props
}: ComponentProps<"button"> & { status?: "ready" | "submitted" | "streaming" | "error" }) {
  const busy = status === "submitted" || status === "streaming";
  return (
    <button
      type="submit"
      aria-label={busy ? "Đang gửi câu hỏi" : "Gửi câu hỏi"}
      disabled={disabled || busy}
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
      {...props}
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
    </button>
  );
}
