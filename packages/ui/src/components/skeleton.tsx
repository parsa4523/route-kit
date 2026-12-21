import { cn } from "@route-kit/ui/lib/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("rk-shimmer rounded-xl", className)}
      {...props}
    />
  );
}

export { Skeleton };
