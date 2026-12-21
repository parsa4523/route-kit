import type { QuoteTelemetry } from "@route-kit/core";
import { Badge } from "@route-kit/ui/components/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@route-kit/ui/components/card";
import { ActivityIcon, AlertTriangleIcon } from "lucide-react";

interface TelemetryStripProps {
  telemetry: QuoteTelemetry;
}

export const TelemetryStrip = ({ telemetry }: TelemetryStripProps) => {
  const totalCacheOps = telemetry.cacheHits + telemetry.cacheMisses;
  const hitRate =
    totalCacheOps > 0
      ? Math.round((telemetry.cacheHits / totalCacheOps) * 100)
      : 0;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="text-muted-foreground flex items-center gap-2 font-mono text-xs tracking-wider uppercase">
          <ActivityIcon className="size-3.5" />
          Live Execution Telemetry
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-3 lg:grid-cols-6">
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground">States</span>
            <span className="font-semibold">{telemetry.evaluatedPaths}</span>
          </div>
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground">LazySP Rounds</span>
            <span className="font-semibold">{telemetry.lazyRounds}</span>
          </div>
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground">Multicall3</span>
            <span className="font-semibold">
              {telemetry.multicallBatches} ({telemetry.rpcCalls} RPC)
            </span>
          </div>
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground">HTTP Calls</span>
            <span className="font-semibold">{telemetry.httpCalls}</span>
          </div>
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground">Cache Hit</span>
            <span className="font-semibold">
              {hitRate}% ({telemetry.cacheHits}/{totalCacheOps})
            </span>
          </div>
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground">Latency</span>
            <span className="font-semibold">{telemetry.durationMs}ms</span>
          </div>
        </div>

        {telemetry.degradedAdapters.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border p-2 text-xs">
            <span className="text-muted-foreground flex items-center gap-1">
              <AlertTriangleIcon className="size-3.5" />
              Degraded adapters:
            </span>
            {telemetry.degradedAdapters.map((item) => (
              <Badge key={item.adapter} variant="destructive">
                {item.adapter}
                {item.usedFallback ? " (fallback)" : ""}
              </Badge>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
};
