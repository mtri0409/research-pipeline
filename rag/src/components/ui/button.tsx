import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

// shadcn/ui button primitive, styled with the workspace tokens.
const buttonVariants = cva("ui-button", {
  variants: {
    variant: { default: "ui-primary", outline: "ui-outline", ghost: "ui-ghost" },
    size: { default: "ui-default", icon: "ui-icon", sm: "ui-small" },
  },
  defaultVariants: { variant: "default", size: "default" },
});

export function Button({ className, variant, size, asChild = false, ...props }:
  ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return <Component data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
