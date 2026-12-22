import type { QuoteTelemetry } from "@route-kit/core";
import { Badge } from "@route-kit/ui/components/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@route-kit/ui/components/collapsible";
import { cn } from "@route-kit/ui/lib/utils";
import { ActivityIcon, AlertTriangleIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";

interface TelemetryStripProps {
  telemetry: QuoteTelemetry;
}

export const TelemetryStrip = ({ telemetry }: TelemetryStripProps) => {
  const [open, setOpen] = useState(false);

  const totalCacheOps = telemetry.cacheHits + telemetry.cacheMisses;
  const hitRate =
    totalCacheOps > 0
      ? Math.round((telemetry.cacheHits / totalCacheOps) * 100)
      : 0;

  return (
    <div className="bg-card border-border rk-well-shadow overflow-hidden rounded-[22px] border">
      <Collapsible onOpenChange={setOpen} open={open}>
        <CollapsibleTrigger
          render={
            <button
              aria-label="Toggle execution telemetry"
              className="hover:bg-surface-elevated/30 flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-3.5 text-left text-xs transition-colors duration-150 outline-none"
              type="button"
            />
          }
        >
          <span className="text-muted-foreground flex items-center gap-2 font-medium">
            <ActivityIcon className="size-3.5" />
            <span>Execution Telemetry</span>
            {telemetry.degradedAdapters.length > 0 ? (
              <Badge variant="destructive">
                {telemetry.degradedAdapters.length} degraded
              </Badge>
            ) : null}
          </span>

          <span className="text-subtle-foreground flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="hidden sm:inline">
              {telemetry.evaluatedPaths} paths · {hitRate}% cache ·
            </span>
            <span className="text-foreground">{telemetry.durationMs}ms</span>
            <ChevronDownIcon
              className={cn(
                "size-3.5 transition-transform duration-200",
                open && "rotate-180"
              )}
            />
          </span>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="border-border flex flex-col gap-3 border-t px-5 py-4">
            <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-3">
              <div className="bg-surface-pill border-border flex flex-col gap-0.5 rounded-2xl border px-3 py-2">
                <span className="text-subtle-foreground text-[11px]">
                  States Evaluated
                </span>
                <span className="text-foreground font-semibold tabular-nums">
                  {telemetry.evaluatedPaths}
                </span>
              </div>
              <div className="bg-surface-pill border-border flex flex-col gap-0.5 rounded-2xl border px-3 py-2">
                <span className="text-subtle-foreground text-[11px]">
                  LazySP Rounds
                </span>
                <span className="text-foreground font-semibold tabular-nums">
                  {telemetry.lazyRounds}
                </span>
              </div>
              <div className="bg-surface-pill border-border flex flex-col gap-0.5 rounded-2xl border px-3 py-2">
                <span className="text-subtle-foreground text-[11px]">
                  Multicall3
                </span>
                <span className="text-foreground font-semibold tabular-nums">
                  {telemetry.multicallBatches} ({telemetry.rpcCalls} RPC)
                </span>
              </div>
              <div className="bg-surface-pill border-border flex flex-col gap-0.5 rounded-2xl border px-3 py-2">
                <span className="text-subtle-foreground text-[11px]">
                  HTTP Calls
                </span>
                <span className="text-foreground font-semibold tabular-nums">
                  {telemetry.httpCalls}
                </span>
              </div>
              <div className="bg-surface-pill border-border flex flex-col gap-0.5 rounded-2xl border px-3 py-2">
                <span className="text-subtle-foreground text-[11px]">
                  Cache Hit
                </span>
                <span className="text-foreground font-semibold tabular-nums">
                  {hitRate}% ({telemetry.cacheHits}/{totalCacheOps})
                </span>
              </div>
              <div className="bg-surface-pill border-border flex flex-col gap-0.5 rounded-2xl border px-3 py-2">
                <span className="text-subtle-foreground text-[11px]">
                  Total Latency
                </span>
                <span className="text-foreground font-semibold tabular-nums">
                  {telemetry.durationMs}ms
                </span>
              </div>
            </div>

            {telemetry.degradedAdapters.length > 0 ? (
              <div className="bg-destructive/10 border-destructive/20 flex flex-wrap items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-xs">
                <span className="text-destructive flex items-center gap-1.5 font-medium">
                  <AlertTriangleIcon className="size-3.5" />
                  Degraded adapters:
                </span>
                {telemetry.degradedAdapters.map((item) => (
                  <Badge key={item.adapter} variant="destructive">
                    {item.adapter}
                    {item.usedFallback ? " (fallback)" : " (excluded)"}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
};
