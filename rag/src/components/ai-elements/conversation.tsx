import { ArrowDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { StickToBottom, useStickToBottomContext } from "use-stick-to-bottom";
import { cn } from "../../lib/utils.ts";

export type ConversationProps = ComponentProps<typeof StickToBottom>;

export function Conversation({ className, ...props }: ConversationProps) {
  return (
    <StickToBottom
      className={cn("relative flex-1 overflow-y-auto", className)}
      initial="instant"
      resize="instant"
      role="log"
      {...props}
    />
  );
}

export function ConversationContent({ className, ...props }: ComponentProps<typeof StickToBottom.Content>) {
  return (
    <StickToBottom.Content
      className={cn("mx-auto flex w-full max-w-3xl flex-col gap-7 px-4 py-7 sm:px-6", className)}
      {...props}
    />
  );
}

export function ConversationEmptyState({
  className,
  title,
  description,
  children,
}: {
  className?: string;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("flex min-h-[50vh] flex-col items-center justify-center px-6 text-center", className)}>
      <div className="mb-4 flex size-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
        <span className="font-serif text-lg italic">R</span>
      </div>
      <h2 className="font-serif text-xl text-foreground">{title}</h2>
      {description ? <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p> : null}
      {children}
    </div>
  );
}

export function ConversationScrollButton({ className }: { className?: string }) {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();

  if (isAtBottom) return null;

  return (
    <button
      type="button"
      aria-label="Cuộn xuống cuối hội thoại"
      className={cn(
        "absolute bottom-4 left-1/2 z-10 flex size-9 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-colors hover:bg-muted hover:text-foreground",
        className,
      )}
      onClick={() => scrollToBottom()}
    >
      <ArrowDown className="size-4" />
    </button>
  );
}
