import * as React from "react";
import { cn } from "@/lib/utils";

export const InputGroup = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "flex flex-col rounded-lg border border-input bg-card/80 focus-within:ring-1 focus-within:ring-ring transition-colors",
      className
    )}
    {...props}
  />
));
InputGroup.displayName = "InputGroup";

export const InputGroupFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "flex items-center justify-between gap-2 px-2.5 py-1.5 border-t border-border/60",
      className
    )}
    {...props}
  />
));
InputGroupFooter.displayName = "InputGroupFooter";
