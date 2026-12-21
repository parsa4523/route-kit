import type { RouteResult } from "@route-kit/core";
import { Badge } from "@route-kit/ui/components/badge";
import { Button } from "@route-kit/ui/components/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@route-kit/ui/components/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@route-kit/ui/components/collapsible";
import { Separator } from "@route-kit/ui/components/separator";
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  LayersIcon,
} from "lucide-react";
import { useState } from "react";

import { formatAmountWithAsset, formatDuration } from "@/lib/format";

interface RouteCardProps {
  route: RouteResult;
  sourceAsset: string;
  targetAsset: string;
  mode: "exact-in" | "exact-out";
  defaultExpanded?: boolean;
}

const getConfidenceBadgeVariant = (
  confidence: RouteResult["confidence"]
): "secondary" | "outline" | "destructive" => {
  if (confidence === "live") {
    return "secondary";
  }
  return "outline";
};

const getStepSourceBadge = (source: "live" | "estimated" | "fallback") => {
  if (source === "live") {
    return <Badge variant="secondary">live</Badge>;
  }
  if (source === "fallback") {
    return <Badge variant="destructive">fallback</Badge>;
  }
  return <Badge variant="outline">est</Badge>;
};

export const RouteCard = ({
  route,
  sourceAsset,
  targetAsset,
  mode,
  defaultExpanded = false,
}: RouteCardProps) => {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const primaryLabel =
    mode === "exact-in"
      ? formatAmountWithAsset(route.amountOut, targetAsset)
      : formatAmountWithAsset(route.amountIn, sourceAsset);

  const primaryCaption =
    mode === "exact-in" ? "Estimated received" : "Total required spend";

  const secondarySummary =
    mode === "exact-in"
      ? `Spend ${formatAmountWithAsset(route.amountIn, sourceAsset)}`
      : `Receive ${formatAmountWithAsset(route.amountOut, targetAsset)}`;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <CardTitle className="font-mono">#{route.rank}</CardTitle>
              {route.tags.map((tag) => (
                <Badge
                  key={tag}
                  variant={tag === "cheapest" ? "default" : "secondary"}
                >
                  {tag}
                </Badge>
              ))}
              <Badge variant={getConfidenceBadgeVariant(route.confidence)}>
                {route.confidence}
              </Badge>
            </div>
            <p className="text-muted-foreground text-xs">{secondarySummary}</p>
          </div>

          <div className="flex flex-col items-end gap-0.5 text-right">
            <span className="font-mono text-lg font-semibold tracking-tight">
              {primaryLabel}
            </span>
            <span className="text-muted-foreground text-xs">
              {primaryCaption}
            </span>
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {/* Multi-hop timeline */}
        <div className="bg-muted/40 flex flex-wrap items-center gap-1.5 border px-3 py-2 text-xs">
          {route.steps.map((step, index) => (
            <div className="flex items-center gap-1.5" key={step.edgeId}>
              {index === 0 ? (
                <span className="text-muted-foreground font-mono">
                  {step.from.split(":")[0]?.toUpperCase()}
                </span>
              ) : null}
              <ArrowRightIcon className="text-muted-foreground size-3" />
              <span className="font-medium">{step.venue}</span>
              {index === route.steps.length - 1 ? (
                <>
                  <ArrowRightIcon className="text-muted-foreground size-3" />
                  <span className="text-muted-foreground font-mono">
                    {step.to.split(":")[1]?.toUpperCase() ??
                      step.to.split(":")[0]?.toUpperCase()}
                  </span>
                </>
              ) : null}
            </div>
          ))}
        </div>

        {/* Summary metrics row */}
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground">All-in Fee</span>
            <span className="font-mono font-medium">
              {route.totalFeePercent}%
            </span>
          </div>
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground flex items-center gap-1">
              <ClockIcon className="size-3" />
              ETA
            </span>
            <span className="font-mono font-medium">
              {formatDuration(route.totalEstimatedSeconds)}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 border p-2">
            <span className="text-muted-foreground flex items-center gap-1">
              <LayersIcon className="size-3" />
              Hops
            </span>
            <span className="font-mono font-medium">
              {route.steps.length} {route.steps.length === 1 ? "step" : "steps"}
            </span>
          </div>
        </div>

        {/* Expandable Fee Waterfall */}
        <Collapsible onOpenChange={setExpanded} open={expanded}>
          <CollapsibleTrigger
            render={
              <Button
                className="w-full justify-between"
                size="sm"
                type="button"
                variant="outline"
              />
            }
          >
            <span>Fee Waterfall &amp; Step Breakdown</span>
            {expanded ? (
              <ChevronUpIcon data-icon="inline-end" />
            ) : (
              <ChevronDownIcon data-icon="inline-end" />
            )}
          </CollapsibleTrigger>

          <CollapsibleContent className="pt-3">
            <div className="flex flex-col gap-3">
              {route.steps.map((step, idx) => (
                <div
                  className="flex flex-col gap-2 border p-3 text-xs"
                  key={step.edgeId}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground font-mono">
                        0{idx + 1}
                      </span>
                      <span className="font-medium">{step.label}</span>
                      {getStepSourceBadge(step.source)}
                    </div>
                    <span className="text-muted-foreground font-mono">
                      {formatDuration(step.estimatedSeconds)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span>
                      {formatAmountWithAsset(step.amountIn, step.assetIn)}
                    </span>
                    <ArrowRightIcon className="text-muted-foreground size-3" />
                    <span className="font-semibold">
                      {formatAmountWithAsset(step.amountOut, step.assetOut)}
                    </span>
                    {step.priceImpactBps > 0 ? (
                      <Badge variant="outline">
                        {(step.priceImpactBps / 100).toFixed(2)}% impact
                      </Badge>
                    ) : null}
                  </div>

                  {step.fees.length > 0 ? (
                    <>
                      <Separator />
                      <div className="flex flex-col gap-1">
                        {step.fees.map((fee) => (
                          <div
                            className="text-muted-foreground flex items-center justify-between gap-2"
                            key={`${step.edgeId}-${fee.kind}-${fee.label}`}
                          >
                            <span className="truncate">
                              {fee.label}
                              {fee.rateBps
                                ? ` (${(fee.rateBps / 100).toFixed(2)}%)`
                                : ""}
                            </span>
                            <span className="text-foreground shrink-0 font-mono">
                              {formatAmountWithAsset(fee.amount, fee.asset)}
                              {fee.amountInSourceUnit &&
                              fee.asset !== sourceAsset
                                ? ` (~${formatAmountWithAsset(fee.amountInSourceUnit, sourceAsset)})`
                                : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : null}

                  {step.warnings.length > 0 ? (
                    <div className="flex flex-col gap-1 pt-1">
                      {step.warnings.map((warning) => (
                        <div
                          className="text-muted-foreground flex items-center gap-1.5"
                          key={warning}
                        >
                          <AlertTriangleIcon className="size-3 shrink-0" />
                          <span>{warning}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </CardContent>

      <CardFooter className="text-muted-foreground justify-between text-xs">
        <span>Effective Rate</span>
        <span className="text-foreground font-mono">
          1 {sourceAsset} = {route.effectivePrice} {targetAsset}
        </span>
      </CardFooter>
    </Card>
  );
};
