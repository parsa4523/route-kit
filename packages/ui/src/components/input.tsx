import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "@route-kit/ui/lib/utils";
import * as React from "react";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "border-border bg-surface-pill text-foreground placeholder:text-subtle-foreground focus-visible:border-foreground/25 focus-visible:ring-foreground/10 aria-invalid:border-destructive aria-invalid:ring-destructive/20 flex h-10 w-full min-w-0 rounded-2xl border px-3.5 py-2 text-sm transition-all duration-150 outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-xs file:font-medium focus-visible:ring-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
        className
      )}
      {...props}
    />
  );
}

export { Input };
