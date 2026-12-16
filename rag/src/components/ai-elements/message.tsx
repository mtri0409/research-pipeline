import { createContext, useContext, type ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

type MessageRole = "user" | "assistant" | "system";

const MessageContext = createContext<{ role: MessageRole }>({ role: "assistant" });

export function Message({
  className,
  from = "assistant",
  ...props
}: ComponentProps<"div"> & { from?: MessageRole }) {
  return (
    <MessageContext.Provider value={{ role: from }}>
      <div
        data-role={from}
        className={cn("flex w-full min-w-0 gap-3", from === "user" ? "justify-end" : "justify-start", className)}
        {...props}
      />
    </MessageContext.Provider>
  );
}

export function MessageContent({ className, ...props }: ComponentProps<"div">) {
  const { role } = useContext(MessageContext);
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 text-sm leading-relaxed",
        role === "user"
          ? "max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-3 text-primary-foreground sm:max-w-[75%]"
          : "w-full max-w-full text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function MessageAvatar({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex size-8 shrink-0 select-none items-center justify-center rounded-full border border-border bg-card text-xs font-medium text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
