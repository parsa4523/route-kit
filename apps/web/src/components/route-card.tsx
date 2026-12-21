import type { EdgeKind, RouteResult, RouteStep } from "@route-kit/core";
import { Badge } from "@route-kit/ui/components/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@route-kit/ui/components/collapsible";
import { Separator } from "@route-kit/ui/components/separator";
import { cn } from "@route-kit/ui/lib/utils";
import {
  AlertTriangleIcon,
  ArrowLeftRightIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  SparklesIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  AnimatedAmount,
  AnimatedPercent,
  AnimatedRate,
} from "@/components/animated-number";
import { AssetIcon } from "@/components/asset-icon";
import { VenueAvatar, resolveVenueBrand } from "@/components/venue-avatar";
import {
  formatAmountWithAsset,
  formatDuration,
  parseNodeParts,
} from "@/lib/format";

interface RouteCardProps {
  route: RouteResult;
  bestRoute?: RouteResult | null;
  sourceAsset: string;
  targetAsset: string;
  mode: "exact-in" | "exact-out";
  selected?: boolean;
  defaultExpanded?: boolean;
  onSelect?: () => void;
  animationDelayMs?: number;
}

const EDGE_KIND_LABELS: Record<EdgeKind, string> = {
  fiat_deposit: "Fiat Deposit",
  fiat_withdraw: "Fiat Withdraw",
  cex_trade: "Orderbook",
  cex_withdraw: "Withdraw",
  cex_deposit: "Deposit",
  dex_swap: "DEX Swap",
  bridge: "Bridge",
};

const EDGE_KIND_SHORT: Record<EdgeKind, string> = {
  fiat_deposit: "Deposit",
  fiat_withdraw: "Payout",
  cex_trade: "Trade",
  cex_withdraw: "Withdraw",
  cex_deposit: "Deposit",
  dex_swap: "Swap",
  bridge: "Bridge",
};

const getConfidenceMeta = (
  confidence: RouteResult["confidence"]
): { dotClass: string; label: string } => {
  if (confidence === "live") {
    return {
      dotClass: "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]",
      label: "Live",
    };
  }
  if (confidence === "partial") {
    return { dotClass: "bg-amber-400", label: "Partial" };
  }
  return { dotClass: "bg-zinc-400", label: "Estimated" };
};

const getFeeToneClass = (totalFeePercent: string): string => {
  const num = Number(totalFeePercent);
  if (!Number.isFinite(num)) {
    return "text-foreground";
  }
  if (num <= 0.45) {
    return "text-emerald-400";
  }
  if (num >= 1.5) {
    return "text-amber-400";
  }
  return "text-foreground";
};

const getStepSourceBadge = (source: "live" | "estimated" | "fallback") => {
  if (source === "live") {
    return (
      <span className="bg-surface-chip text-muted-foreground inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium">
        <span className="size-1.5 rounded-full bg-emerald-400" />
        Live
      </span>
    );
  }
  if (source === "fallback") {
    return <Badge variant="destructive">fallback</Badge>;
  }
  return (
    <span className="border-border text-subtle-foreground inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium">
      Est
    </span>
  );
};

const getUniqueVenues = (steps: RouteStep[]) => {
  const seen = new Set<string>();
  const result: { id: string; raw: string; label: string }[] = [];
  for (const step of steps) {
    const brand = resolveVenueBrand(step.venue);
    if (!seen.has(brand.id)) {
      seen.add(brand.id);
      result.push({ id: brand.id, raw: step.venue, label: brand.label });
    }
  }
  return result;
};

const computeRouteDelta = (
  route: RouteResult,
  bestRoute: RouteResult | null | undefined,
  mode: "exact-in" | "exact-out"
): { costDeltaLabel: string | null; speedGainLabel: string | null } => {
  if (!bestRoute || bestRoute.id === route.id) {
    return { costDeltaLabel: null, speedGainLabel: null };
  }

  let costDeltaLabel: string | null = null;
  if (mode === "exact-in") {
    const bestOut = Number(bestRoute.amountOut);
    const currOut = Number(route.amountOut);
    if (Number.isFinite(bestOut) && bestOut > 0 && Number.isFinite(currOut)) {
      const pct = ((currOut - bestOut) / bestOut) * 100;
      if (Math.abs(pct) >= 0.01) {
        costDeltaLabel = `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
      }
    }
  } else {
    const bestIn = Number(bestRoute.amountIn);
    const currIn = Number(route.amountIn);
    if (Number.isFinite(bestIn) && bestIn > 0 && Number.isFinite(currIn)) {
      const pct = ((currIn - bestIn) / bestIn) * 100;
      if (Math.abs(pct) >= 0.01) {
        costDeltaLabel = `${pct > 0 ? "+" : ""}${pct.toFixed(2)}% cost`;
      }
    }
  }

  let speedGainLabel: string | null = null;
  const savedSeconds =
    bestRoute.totalEstimatedSeconds - route.totalEstimatedSeconds;
  if (savedSeconds >= 20) {
    speedGainLabel = `${formatDuration(savedSeconds)} faster`;
  }

  return { costDeltaLabel, speedGainLabel };
};

const computeInvertedRate = (effectivePrice: string): number | null => {
  const num = Number(effectivePrice);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return 1 / num;
};

interface StepTimelineItemProps {
  step: RouteStep;
  index: number;
  isLast: boolean;
  sourceAsset: string;
}

const StepTimelineItem = ({
  step,
  index,
  isLast,
  sourceAsset,
}: StepTimelineItemProps) => {
  const fromParts = parseNodeParts(step.from);
  const toParts = parseNodeParts(step.to);
  const brand = resolveVenueBrand(step.venue);

  return (
    <div
      className="rk-pop-in relative flex gap-3"
      style={{ animationDelay: `${index * 45}ms` }}
    >
      {/* Left Vertical Spine & Venue Favicon Node */}
      <div className="flex flex-col items-center">
        <div className="relative z-10 mt-1">
          <VenueAvatar
            className="ring-card border-border border ring-4"
            size="lg"
            venue={step.venue}
          />
          <span className="bg-surface-elevated border-card text-foreground absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border font-mono text-[9px] font-semibold">
            {index + 1}
          </span>
        </div>
        {isLast ? null : (
          <div className="bg-border my-1 w-px flex-1 rounded-full" />
        )}
      </div>

      {/* Right Step Detail Card */}
      <div
        className={cn(
          "bg-surface-pill border-border hover:border-foreground/12 flex min-w-0 flex-1 flex-col gap-2.5 rounded-2xl border p-3.5 text-xs transition-colors duration-150",
          isLast ? "mb-0" : "mb-2.5"
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-foreground font-semibold">{brand.label}</span>
            <span className="bg-surface-chip text-muted-foreground rounded-full px-2 py-0.5 text-[10px] font-medium">
              {EDGE_KIND_LABELS[step.kind]}
            </span>
            {getStepSourceBadge(step.source)}
          </div>
          <span className="text-subtle-foreground flex items-center gap-1 font-mono text-[11px] tabular-nums">
            <ClockIcon className="size-3" />
            {formatDuration(step.estimatedSeconds)}
          </span>
        </div>

        <p className="text-muted-foreground -mt-1 text-[11px] leading-snug">
          {step.label}
        </p>

        {/* Asset In -> Asset Out Visual Pill */}
        <div className="bg-card/80 border-border flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-2 font-mono text-xs tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <AssetIcon
              asset={step.assetIn}
              size="sm"
              venueId={fromParts.venueId}
              venueKind={fromParts.venueKind}
            />
            <span className="text-muted-foreground">
              {formatAmountWithAsset(step.amountIn, step.assetIn)}
            </span>
          </span>

          <ArrowRightIcon className="text-subtle-foreground size-3 shrink-0" />

          <span className="inline-flex items-center gap-1.5">
            <AssetIcon
              asset={step.assetOut}
              size="sm"
              venueId={toParts.venueId}
              venueKind={toParts.venueKind}
            />
            <span className="text-foreground font-semibold">
              {formatAmountWithAsset(step.amountOut, step.assetOut)}
            </span>
          </span>

          {step.priceImpactBps > 0 ? (
            <span
              className={cn(
                "ml-auto rounded-full px-2 py-0.5 text-[10px] font-medium",
                step.priceImpactBps >= 100
                  ? "bg-amber-500/15 text-amber-400"
                  : "bg-surface-chip text-muted-foreground"
              )}
            >
              {(step.priceImpactBps / 100).toFixed(2)}% impact
            </span>
          ) : null}
        </div>

        {/* Itemized Fees */}
        {step.fees.length > 0 ? (
          <>
            <Separator />
            <div className="flex flex-col gap-1.5">
              {step.fees.map((fee) => (
                <div
                  className="flex items-center justify-between gap-2 text-[11px]"
                  key={`${step.edgeId}-${fee.kind}-${fee.label}`}
                >
                  <span className="text-muted-foreground truncate">
                    {fee.label}
                    {fee.rateBps ? (
                      <span className="text-subtle-foreground ml-1 font-mono">
                        ({(fee.rateBps / 100).toFixed(2)}%)
                      </span>
                    ) : null}
                  </span>
                  <span className="text-foreground shrink-0 font-mono tabular-nums">
                    {formatAmountWithAsset(fee.amount, fee.asset)}
                    {fee.amountInSourceUnit && fee.asset !== sourceAsset ? (
                      <span className="text-subtle-foreground ml-1">
                        (~
                        {formatAmountWithAsset(
                          fee.amountInSourceUnit,
                          sourceAsset
                        )}
                        )
                      </span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}

        {/* Warnings */}
        {step.warnings.length > 0 ? (
          <div className="flex flex-col gap-1 rounded-xl bg-amber-500/10 px-2.5 py-2">
            {step.warnings.map((warning) => (
              <div
                className="flex items-center gap-1.5 text-[11px] text-amber-400"
                key={warning}
              >
                <AlertTriangleIcon className="size-3 shrink-0" />
                <span>{warning}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
};

interface RouteBadgesProps {
  rank: number;
  tags: RouteResult["tags"];
  costDeltaLabel: string | null;
  speedGainLabel: string | null;
}

const RouteBadges = ({
  rank,
  tags,
  costDeltaLabel,
  speedGainLabel,
}: RouteBadgesProps) => (
  <>
    {rank === 1 ? (
      <Badge variant="default">
        <SparklesIcon className="size-2.5" />
        Best
      </Badge>
    ) : null}
    {tags
      .filter((tag) => !(rank === 1 && tag === "cheapest"))
      .map((tag) => (
        <Badge key={tag} variant="secondary">
          {tag === "fastest" ? <ZapIcon className="size-2.5" /> : null}
          {tag}
        </Badge>
      ))}
    {costDeltaLabel ? (
      <span className="bg-surface-chip text-muted-foreground rounded-full px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums">
        {costDeltaLabel}
      </span>
    ) : null}
    {speedGainLabel ? (
      <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-400 tabular-nums">
        {speedGainLabel}
      </span>
    ) : null}
  </>
);

export const RouteCard = ({
  route,
  bestRoute,
  sourceAsset,
  targetAsset,
  mode,
  selected = false,
  defaultExpanded = false,
  onSelect,
  animationDelayMs = 0,
}: RouteCardProps) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [copied, setCopied] = useState(false);
  const [invertRate, setInvertRate] = useState(false);

  const uniqueVenues = getUniqueVenues(route.steps);
  const confidence = getConfidenceMeta(route.confidence);
  const { costDeltaLabel, speedGainLabel } = computeRouteDelta(
    route,
    bestRoute,
    mode
  );

  const primaryRawAmount =
    mode === "exact-in" ? route.amountOut : route.amountIn;

  const primarySymbol = mode === "exact-in" ? targetAsset : sourceAsset;

  const secondarySummary =
    mode === "exact-in"
      ? `Pay ${formatAmountWithAsset(route.amountIn, sourceAsset)}`
      : `Receive ${formatAmountWithAsset(route.amountOut, targetAsset)}`;

  const venueHeadline = uniqueVenues.map((v) => v.label).join(" · ");
  const invertedRate = computeInvertedRate(route.effectivePrice);
  const showInvertedRate = invertRate && invertedRate !== null;

  const handleCopySummary = async () => {
    const hopPath = route.steps.map((s) => s.venue).join(" -> ");
    const summary = `Route #${route.rank}: ${formatAmountWithAsset(route.amountIn, sourceAsset)} -> ${formatAmountWithAsset(route.amountOut, targetAsset)} via ${hopPath} (${route.totalFeePercent}% fee, ${formatDuration(route.totalEstimatedSeconds)})`;
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      toast.success("Route summary copied");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Unable to copy to clipboard");
    }
  };

  return (
    <div
      className={cn(
        "rk-fade-up bg-card rk-well-shadow group/route flex flex-col overflow-hidden rounded-[24px] border transition-all duration-200",
        selected
          ? "border-foreground/25 ring-foreground/10 ring-1"
          : "border-border hover:border-foreground/14"
      )}
      style={{ animationDelay: `${animationDelayMs}ms` }}
    >
      {/* Clickable Summary Body */}
      <button
        className="hover:bg-surface-elevated/18 focus-visible:ring-ring/50 flex w-full cursor-pointer flex-col gap-3.5 px-5 pt-4.5 pb-4 text-left transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-inset"
        onClick={onSelect}
        type="button"
      >
        {/* Top Row: Stacked Favicons + Provider Title + Badges | Primary Output + Selection Check */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {/* Overlapping Venue Favicon Stack */}
            <div className="flex shrink-0 items-center -space-x-2">
              {uniqueVenues.slice(0, 3).map((v) => (
                <VenueAvatar
                  className="ring-card border-border border ring-2"
                  key={v.id}
                  size="lg"
                  venue={v.raw}
                />
              ))}
            </div>

            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-foreground truncate text-sm font-semibold tracking-tight">
                  {venueHeadline}
                </span>
                <RouteBadges
                  costDeltaLabel={costDeltaLabel}
                  rank={route.rank}
                  speedGainLabel={speedGainLabel}
                  tags={route.tags}
                />
              </div>

              <div className="text-muted-foreground flex items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={cn("size-1.5 rounded-full", confidence.dotClass)}
                  />
                  <span>{confidence.label}</span>
                </span>
                <span className="text-subtle-foreground">·</span>
                <span className="truncate">{secondarySummary}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-start gap-2.5">
            <div className="flex flex-col items-end gap-0.5 text-right">
              <div className="flex items-baseline gap-1.5 font-mono tracking-tight tabular-nums">
                <AnimatedAmount
                  asset={primarySymbol}
                  className="text-foreground text-[19px] leading-none font-semibold"
                  value={primaryRawAmount}
                />
                <span className="text-muted-foreground text-xs font-medium">
                  {primarySymbol}
                </span>
              </div>
              <span className="text-subtle-foreground text-[11px]">
                {mode === "exact-in" ? "Est. receive" : "Est. spend"}
              </span>
            </div>

            {/* Tactile Selection Indicator */}
            <span
              className={cn(
                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition-all duration-150",
                selected
                  ? "border-primary bg-primary text-primary-foreground scale-100"
                  : "border-border bg-surface-pill scale-95 opacity-60 group-hover/route:opacity-100"
              )}
            >
              {selected ? (
                <CheckIcon className="size-3" strokeWidth={3} />
              ) : null}
            </span>
          </div>
        </div>

        {/* Visual Multi-Hop Journey Track with Favicons */}
        <div className="bg-surface-pill border-border flex flex-wrap items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs">
          {route.steps.map((step, index) => {
            const brand = resolveVenueBrand(step.venue);
            return (
              <div className="flex items-center gap-1.5" key={step.edgeId}>
                {index > 0 ? (
                  <ArrowRightIcon className="text-subtle-foreground size-3 shrink-0" />
                ) : null}
                <span className="bg-card border-border inline-flex items-center gap-1.5 rounded-full border py-0.5 pr-2.5 pl-1">
                  <VenueAvatar size="xs" venue={step.venue} />
                  <span className="text-foreground text-[11px] font-medium">
                    {brand.label}
                  </span>
                  <span className="text-subtle-foreground text-[10px]">
                    {EDGE_KIND_SHORT[step.kind]}
                  </span>
                </span>
              </div>
            );
          })}
        </div>

        {/* Quiet Inline Metric Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            <span className="text-muted-foreground inline-flex items-center gap-1.5">
              <span>Fee</span>
              <AnimatedPercent
                className={cn(
                  "font-mono font-semibold tabular-nums",
                  getFeeToneClass(route.totalFeePercent)
                )}
                value={route.totalFeePercent}
              />
            </span>

            <span className="text-muted-foreground inline-flex items-center gap-1">
              <ClockIcon className="text-subtle-foreground size-3" />
              <span className="text-foreground font-mono font-medium tabular-nums">
                {formatDuration(route.totalEstimatedSeconds)}
              </span>
            </span>

            <span className="text-subtle-foreground font-mono text-[11px] tabular-nums">
              {route.steps.length} {route.steps.length === 1 ? "step" : "steps"}
            </span>
          </div>

          <span className="text-subtle-foreground font-mono text-[11px] tabular-nums">
            #{route.rank}
          </span>
        </div>
      </button>

      {/* Expandable Timeline Controls + Breakdown */}
      <div className="px-5 pb-4">
        <Collapsible onOpenChange={setExpanded} open={expanded}>
          <div className="flex items-center gap-2">
            <CollapsibleTrigger
              render={
                <button
                  aria-label="Toggle step breakdown and fee waterfall"
                  className="bg-surface-chip/70 hover:bg-surface-elevated text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex h-9 flex-1 cursor-pointer items-center justify-between rounded-full px-4 text-xs font-medium transition-all duration-150 outline-none focus-visible:ring-2 active:scale-[0.99]"
                  type="button"
                />
              }
            >
              <span>
                {expanded
                  ? "Hide step breakdown"
                  : `Inspect ${route.steps.length} ${route.steps.length === 1 ? "step" : "steps"} & fees`}
              </span>
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform duration-200",
                  expanded && "rotate-180"
                )}
              />
            </CollapsibleTrigger>

            <button
              aria-label="Invert effective rate"
              className="bg-surface-chip/70 hover:bg-surface-elevated text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-all duration-150 outline-none focus-visible:ring-2 active:scale-95"
              onClick={() => setInvertRate((prev) => !prev)}
              title="Flip exchange rate"
              type="button"
            >
              <ArrowLeftRightIcon className="size-3.5" />
            </button>

            <button
              aria-label="Copy route summary"
              className="bg-surface-chip/70 hover:bg-surface-elevated text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-all duration-150 outline-none focus-visible:ring-2 active:scale-95"
              onClick={() => {
                handleCopySummary().catch(() => {
                  // Handled in handleCopySummary
                });
              }}
              title="Copy route summary"
              type="button"
            >
              {copied ? (
                <CheckIcon className="size-3.5 text-emerald-400" />
              ) : (
                <CopyIcon className="size-3.5" />
              )}
            </button>
          </div>

          <CollapsibleContent className="pt-4">
            <div className="flex flex-col">
              {route.steps.map((step, idx) => (
                <StepTimelineItem
                  index={idx}
                  isLast={idx === route.steps.length - 1}
                  key={step.edgeId}
                  sourceAsset={sourceAsset}
                  step={step}
                />
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* Interactive Rate Footer */}
      <button
        className="border-border bg-surface-pill/40 hover:bg-surface-pill/70 text-muted-foreground flex w-full cursor-pointer items-center justify-between border-t px-5 py-2.5 text-xs transition-colors duration-150 outline-none"
        onClick={() => setInvertRate((prev) => !prev)}
        type="button"
      >
        <span>Effective rate</span>
        <span className="text-foreground inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
          <span>1 {showInvertedRate ? targetAsset : sourceAsset} =</span>
          <AnimatedRate
            value={showInvertedRate ? invertedRate : route.effectivePrice}
          />
          <span>{showInvertedRate ? sourceAsset : targetAsset}</span>
        </span>
      </button>
    </div>
  );
};
