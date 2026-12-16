import { math } from "@streamdown/math";
import type { ComponentProps } from "react";
import { Streamdown } from "streamdown";
import { cn } from "../../lib/utils.ts";

export function Response({ className, plugins, controls, ...props }: ComponentProps<typeof Streamdown>) {
  return (
    <Streamdown
      className={cn("response-markdown w-full text-[0.9375rem] leading-7", className)}
      controls={controls ?? false}
      plugins={{ math, ...plugins }}
      {...props}
    />
  );
}
