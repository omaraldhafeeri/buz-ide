import * as React from "react";
import { cn } from "@/lib/utils";

export interface ItemProps extends React.HTMLAttributes<HTMLDivElement> {
  active?: boolean;
}

export const Item = React.forwardRef<HTMLDivElement, ItemProps>(
  ({ className, active, ...props }, ref) => (
    <div
      ref={ref}
      data-active={active ? "true" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors hover:bg-accent/70 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground cursor-pointer select-none",
        className
      )}
      {...props}
    />
  )
);
Item.displayName = "Item";
