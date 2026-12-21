import { NumberFlowGroup } from "@number-flow/react";
import {
  ALL_EXCHANGE_IDS,
  EVM_CHAIN_IDS,
  getRouteKitMeta,
} from "@route-kit/core";
import type {
  AdapterHealthStatus,
  DemoPreset,
  EvmChainId,
  OrderType,
  QuoteMode,
  QuoteRequest,
  QuoteResponse,
  RankBy,
  RouteKitMeta,
  RouteResult,
} from "@route-kit/core";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@route-kit/ui/components/alert";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@route-kit/ui/components/empty";
import { Skeleton } from "@route-kit/ui/components/skeleton";
import { Spinner } from "@route-kit/ui/components/spinner";
import { cn } from "@route-kit/ui/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  ArrowDownIcon,
  ChevronDownIcon,
  CompassIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  AnimatedAmount,
  AnimatedPercent,
  AnimatedRate,
} from "@/components/animated-number";
import Header from "@/components/header";
import { NodePicker } from "@/components/node-picker";
import { RouteCard } from "@/components/route-card";
import { SettingsDialog } from "@/components/settings-dialog";
import { TelemetryStrip } from "@/components/telemetry-strip";
import { VenuePreferencesDialog } from "@/components/venue-preferences";
import { fetchHealth, fetchMeta, fetchQuote } from "@/lib/api";
import {
  extractAssetFromNodeId,
  formatDuration,
  formatVenueSubtitle,
  getQuickAmountsForAsset,
  loadVenuePreferences,
  saveVenuePreferences,
} from "@/lib/format";
import type { SavedVenuePreferences } from "@/lib/format";

const RANK_TABS: { id: RankBy; label: string }[] = [
  { id: "cheapest", label: "Cheapest" },
  { id: "fastest", label: "Fastest" },
  { id: "balanced", label: "Balanced" },
];

const SANITIZE_AMOUNT_REGEX = /[^0-9.]/gu;

const sanitizeNumericInput = (raw: string): string => {
  const cleaned = raw.replaceAll(SANITIZE_AMOUNT_REGEX, "");
  const firstDot = cleaned.indexOf(".");
  if (firstDot === -1) {
    return cleaned;
  }
  return (
    cleaned.slice(0, firstDot + 1) +
    cleaned.slice(firstDot + 1).replaceAll(".", "")
  );
};

const collectCleanedRpcs = (
  customRpcs: Partial<Record<EvmChainId, string>>
): Partial<Record<EvmChainId, string>> | undefined => {
  const cleaned: Partial<Record<EvmChainId, string>> = {};
  for (const chain of EVM_CHAIN_IDS) {
    const url = customRpcs[chain]?.trim();
    if (url) {
      cleaned[chain] = url;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
};

const collectCleanedFeeTiers = (
  userFeeTiers: SavedVenuePreferences["userFeeTiers"]
): SavedVenuePreferences["userFeeTiers"] | undefined => {
  const cleaned = Object.fromEntries(
    Object.entries(userFeeTiers).filter(
      ([, tier]) =>
        tier !== undefined &&
        (tier.makerBps !== undefined || tier.takerBps !== undefined)
    )
  );
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
};

const buildQuoteRequest = (params: {
  from: string;
  to: string;
  amount: string;
  mode: QuoteMode;
  rankBy: RankBy;
  orderType: OrderType;
  includeApprovalGas: boolean;
  defiOnly: boolean;
  prefs: SavedVenuePreferences;
}): QuoteRequest => ({
  from: params.from,
  to: params.to,
  amount: params.amount,
  mode: params.mode,
  rankBy: params.rankBy,
  orderType: params.orderType,
  includeApprovalGas: params.includeApprovalGas,
  filters: {
    defiOnly: params.defiOnly,
    includeExchanges: params.defiOnly ? [] : params.prefs.exchanges,
    includeChains: params.prefs.chains,
    includeDexes: params.prefs.dexes,
    includeBridges: params.prefs.bridges,
  },
  userFeeTiers: collectCleanedFeeTiers(params.prefs.userFeeTiers),
  customRpcs: collectCleanedRpcs(params.prefs.customRpcs),
});

const getVenuesSummary = (prefs: SavedVenuePreferences): string => {
  if (prefs.defiOnly) {
    return `DeFi Only · ${prefs.chains.length} chains`;
  }
  if (prefs.exchanges.length === ALL_EXCHANGE_IDS.length) {
    return `All Venues · ${prefs.chains.length} chains`;
  }
  return `${prefs.exchanges.length} CEX · ${prefs.chains.length} chains`;
};

const checkHasCustomSettings = (
  orderType: OrderType,
  includeApprovalGas: boolean,
  prefs: SavedVenuePreferences
): boolean => {
  if (orderType !== "taker" || includeApprovalGas) {
    return true;
  }
  const hasFeeTiers = Object.values(prefs.userFeeTiers).some(
    (t) =>
      t !== undefined && (t.makerBps !== undefined || t.takerBps !== undefined)
  );
  if (hasFeeTiers) {
    return true;
  }
  return Object.values(prefs.customRpcs).some(
    (url) => url !== undefined && url.trim().length > 0
  );
};

const getCtaLabel = (
  loading: boolean,
  hasQuote: boolean,
  isStale: boolean
): string => {
  if (loading) {
    return "Finding optimal routes";
  }
  if (hasQuote && !isStale) {
    return "Refresh Routes";
  }
  return "Find Routes";
};

interface QuickAmountChipsProps {
  asset: string;
  currentAmount: string;
  onSelect: (val: string) => void;
}

const QuickAmountChips = ({
  asset,
  currentAmount,
  onSelect,
}: QuickAmountChipsProps) => {
  const quickAmounts = getQuickAmountsForAsset(asset);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {quickAmounts.map((preset) => (
        <button
          className={cn(
            "cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-all duration-150 active:scale-95",
            currentAmount === preset.value
              ? "bg-surface-elevated text-foreground"
              : "bg-surface-chip text-muted-foreground hover:bg-surface-elevated hover:text-foreground"
          )}
          key={preset.label}
          onClick={() => onSelect(preset.value)}
          type="button"
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
};

interface SwapLegCardProps {
  inputId: string;
  pickerId: string;
  label: string;
  pickerLabel: string;
  activeModeTag: string;
  inactiveModeCta: string;
  isActiveLeg: boolean;
  isStaleOutput: boolean;
  isLoadingOutput: boolean;
  quotedAmount?: string;
  nodeId: string;
  meta: RouteKitMeta;
  pulseKey: number;
  amount: string;
  onActivateLeg: () => void;
  onAmountChange: (val: string) => void;
  onNodeChange: (val: string) => void;
  trailingFooter?: React.ReactNode;
}

const SwapLegCard = ({
  inputId,
  pickerId,
  label,
  pickerLabel,
  activeModeTag,
  inactiveModeCta,
  isActiveLeg,
  isStaleOutput,
  isLoadingOutput,
  quotedAmount,
  nodeId,
  meta,
  pulseKey,
  amount,
  onActivateLeg,
  onAmountChange,
  onNodeChange,
  trailingFooter,
}: SwapLegCardProps) => {
  const asset = extractAssetFromNodeId(nodeId);
  const hasCalculatedValue = Boolean(quotedAmount && !isStaleOutput);

  const renderAmountControl = () => {
    if (isLoadingOutput) {
      return <Skeleton className="h-11 w-44 rounded-2xl" />;
    }

    if (isActiveLeg) {
      return (
        <input
          aria-label={`${label} amount`}
          autoComplete="off"
          className="text-foreground placeholder:text-subtle-foreground w-full min-w-0 bg-transparent text-[34px] leading-none font-medium tracking-tight tabular-nums outline-none sm:text-[40px]"
          id={inputId}
          inputMode="decimal"
          onChange={(e) => onAmountChange(sanitizeNumericInput(e.target.value))}
          placeholder="0"
          type="text"
          value={amount}
        />
      );
    }

    return (
      <button
        aria-label={`Edit ${label} amount`}
        className={cn(
          "flex min-h-[40px] w-full min-w-0 cursor-text items-center overflow-hidden bg-transparent text-left text-[34px] leading-none font-medium tracking-tight tabular-nums transition-colors duration-150 outline-none sm:text-[40px]",
          hasCalculatedValue ? "text-foreground" : "text-subtle-foreground"
        )}
        id={inputId}
        onClick={onActivateLeg}
        type="button"
      >
        {hasCalculatedValue && quotedAmount ? (
          <AnimatedAmount asset={asset} value={quotedAmount} />
        ) : (
          <span>0</span>
        )}
      </button>
    );
  };

  return (
    <div
      className={cn(
        "bg-card border-border rk-well-shadow focus-within:border-foreground/18 flex flex-col gap-3 rounded-[26px] border px-6 py-5 transition-all duration-200",
        pulseKey > 0 && "rk-swap-pulse"
      )}
    >
      <div className="flex items-center justify-between">
        <label
          className="text-muted-foreground text-[14px] font-medium"
          htmlFor={inputId}
        >
          {label}
        </label>
        {isActiveLeg ? (
          <span className="text-subtle-foreground text-[11px] font-medium">
            {activeModeTag}
          </span>
        ) : (
          <button
            className="text-subtle-foreground hover:text-foreground cursor-pointer text-[11px] font-medium transition-colors"
            onClick={onActivateLeg}
            type="button"
          >
            {inactiveModeCta}
          </button>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        {renderAmountControl()}

        <NodePicker
          id={pickerId}
          label={pickerLabel}
          meta={meta}
          onChange={onNodeChange}
          value={nodeId}
        />
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-muted-foreground truncate text-[13px]">
          {formatVenueSubtitle(nodeId)}
        </span>

        {isActiveLeg ? (
          <QuickAmountChips
            asset={asset}
            currentAmount={amount}
            onSelect={onAmountChange}
          />
        ) : (
          trailingFooter
        )}
      </div>
    </div>
  );
};

interface RoutesSectionProps {
  quoteResponse: QuoteResponse;
  activeRoute: RouteResult | null;
  sourceAsset: string;
  targetAsset: string;
  onSelectRoute: (routeId: string) => void;
}

const RoutesSection = ({
  quoteResponse,
  activeRoute,
  sourceAsset,
  targetAsset,
  onSelectRoute,
}: RoutesSectionProps) => (
  <section className="mt-6 flex w-full flex-col gap-3.5">
    <div className="flex items-center justify-between px-1">
      <span className="text-muted-foreground text-xs font-medium">
        {quoteResponse.routes.length}{" "}
        {quoteResponse.routes.length === 1 ? "Route" : "Routes"} ·{" "}
        <span className="capitalize">{quoteResponse.request.rankBy}</span>
      </span>
      <span className="text-subtle-foreground font-mono text-[11px]">
        {quoteResponse.request.orderType} · {quoteResponse.request.mode}
      </span>
    </div>

    {quoteResponse.routes.length === 0 ? (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CompassIcon />
          </EmptyMedia>
          <EmptyTitle>No viable routes found</EmptyTitle>
          <EmptyDescription>
            Try enabling additional exchanges, transit chains, or bridges in
            Venues.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    ) : (
      <div className="flex flex-col gap-3">
        {quoteResponse.routes.map((route, idx) => (
          <RouteCard
            animationDelayMs={idx * 55}
            bestRoute={quoteResponse.routes[0] ?? null}
            defaultExpanded={idx === 0}
            key={route.id}
            mode={quoteResponse.request.mode}
            onSelect={() => onSelectRoute(route.id)}
            route={route}
            selected={activeRoute?.id === route.id}
            sourceAsset={sourceAsset}
            targetAsset={targetAsset}
          />
        ))}
      </div>
    )}

    <TelemetryStrip telemetry={quoteResponse.telemetry} />
  </section>
);

const isResponseStale = (
  quoteResponse: QuoteResponse | null,
  fromNode: string,
  toNode: string,
  amount: string,
  mode: QuoteMode
): boolean => {
  if (!quoteResponse) {
    return false;
  }
  const req = quoteResponse.request;
  return (
    req.from !== fromNode ||
    req.to !== toNode ||
    req.amount !== amount ||
    req.mode !== mode
  );
};

interface StrategyTabBarProps {
  rankBy: RankBy;
  onChange: (nextRank: RankBy) => void;
}

const StrategyTabBar = ({ rankBy, onChange }: StrategyTabBarProps) => {
  const activeTabIndex = RANK_TABS.findIndex((t) => t.id === rankBy);

  return (
    <div
      aria-label="Route ranking strategy"
      className="relative mb-6 inline-grid grid-cols-3 items-center rounded-full p-1"
      role="tablist"
    >
      <span
        aria-hidden="true"
        className="bg-surface-elevated pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          transform: `translateX(${Math.max(0, activeTabIndex) * 100}%)`,
        }}
      />
      {RANK_TABS.map((tab) => {
        const active = rankBy === tab.id;
        return (
          <button
            aria-selected={active}
            className={cn(
              "focus-visible:ring-ring/50 relative z-10 min-w-[94px] cursor-pointer rounded-full px-4 py-2 text-[14px] font-medium transition-colors duration-200 outline-none focus-visible:ring-2",
              active
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground/85"
            )}
            key={tab.id}
            onClick={() => onChange(tab.id)}
            role="tab"
            type="button"
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
};

interface RateSummaryBarProps {
  route: RouteResult;
  sourceAsset: string;
  targetAsset: string;
  expanded: boolean;
  onToggle: () => void;
}

const RateSummaryBar = ({
  route,
  sourceAsset,
  targetAsset,
  expanded,
  onToggle,
}: RateSummaryBarProps) => (
  <NumberFlowGroup>
    <button
      className="text-muted-foreground hover:text-foreground mt-4 flex cursor-pointer flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full px-3 py-1.5 text-xs transition-colors duration-150 outline-none"
      onClick={onToggle}
      type="button"
    >
      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
        <span>1 {sourceAsset} =</span>
        <AnimatedRate value={route.effectivePrice} />
        <span>{targetAsset}</span>
      </span>
      <span className="text-subtle-foreground">|</span>
      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
        <AnimatedPercent value={route.totalFeePercent} />
        <span>fee</span>
      </span>
      <span className="text-subtle-foreground">·</span>
      <span className="font-mono tabular-nums">
        {formatDuration(route.totalEstimatedSeconds)}
      </span>
      <ChevronDownIcon
        className={cn(
          "size-3.5 transition-transform duration-200",
          expanded && "rotate-180"
        )}
      />
    </button>
  </NumberFlowGroup>
);

interface ResultsPanelProps {
  loading: boolean;
  error: string | null;
  quoteResponse: QuoteResponse | null;
  activeRoute: RouteResult | null;
  routesExpanded: boolean;
  sourceAsset: string;
  targetAsset: string;
  onToggleExpanded: () => void;
  onSelectRoute: (routeId: string) => void;
}

const ResultsPanel = ({
  loading,
  error,
  quoteResponse,
  activeRoute,
  routesExpanded,
  sourceAsset,
  targetAsset,
  onToggleExpanded,
  onSelectRoute,
}: ResultsPanelProps) => (
  <>
    {activeRoute && !loading ? (
      <RateSummaryBar
        expanded={routesExpanded}
        onToggle={onToggleExpanded}
        route={activeRoute}
        sourceAsset={sourceAsset}
        targetAsset={targetAsset}
      />
    ) : null}

    {error ? (
      <div className="rk-fade-up mt-5 w-full">
        <Alert variant="destructive">
          <AlertCircleIcon />
          <AlertTitle>Unable to compute route</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    ) : null}

    {loading ? (
      <div className="mt-6 flex w-full flex-col gap-3">
        <div className="bg-card border-border flex flex-col gap-3.5 rounded-[24px] border p-5">
          <div className="flex items-center justify-between">
            <Skeleton className="h-5 w-36 rounded-full" />
            <Skeleton className="h-6 w-28 rounded-full" />
          </div>
          <Skeleton className="h-9 w-full rounded-2xl" />
          <div className="grid grid-cols-3 gap-2">
            <Skeleton className="h-12 w-full rounded-2xl" />
            <Skeleton className="h-12 w-full rounded-2xl" />
            <Skeleton className="h-12 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    ) : null}

    {!loading && quoteResponse && routesExpanded ? (
      <RoutesSection
        activeRoute={activeRoute}
        onSelectRoute={onSelectRoute}
        quoteResponse={quoteResponse}
        sourceAsset={sourceAsset}
        targetAsset={targetAsset}
      />
    ) : null}
  </>
);

const RouteExplorerPage = () => {
  const [meta, setMeta] = useState<RouteKitMeta>(() => getRouteKitMeta());
  const [apiStatus, setApiStatus] = useState<
    "ok" | "degraded" | "offline" | "loading"
  >("loading");
  const [healthAdapters, setHealthAdapters] = useState<AdapterHealthStatus[]>(
    []
  );
  const [refreshingHealth, setRefreshingHealth] = useState(false);

  const [fromNode, setFromNode] = useState("bank:IRT");
  const [toNode, setToNode] = useState("wallet:base:ETH");
  const [amount, setAmount] = useState("50000000");
  const [mode, setMode] = useState<QuoteMode>("exact-in");
  const [rankBy, setRankBy] = useState<RankBy>("cheapest");
  const [orderType, setOrderType] = useState<OrderType>("taker");
  const [includeApprovalGas, setIncludeApprovalGas] = useState(false);

  const [prefs, setPrefs] = useState<SavedVenuePreferences>(() =>
    loadVenuePreferences()
  );

  const [venuesOpen, setVenuesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [routesExpanded, setRoutesExpanded] = useState(true);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [swapRotation, setSwapRotation] = useState(0);
  const [swapPulseKey, setSwapPulseKey] = useState(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quoteResponse, setQuoteResponse] = useState<QuoteResponse | null>(
    null
  );

  useEffect(() => {
    saveVenuePreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [remoteMeta, health] = await Promise.all([
          fetchMeta(),
          fetchHealth(),
        ]);
        if (!active) {
          return;
        }
        setMeta(remoteMeta);
        setApiStatus(health.status);
        setHealthAdapters(health.adapters);
      } catch {
        if (active) {
          setApiStatus("offline");
        }
      }
    };
    init().catch(() => {
      // Handled inside init
    });
    return () => {
      active = false;
    };
  }, []);

  const refreshHealth = async () => {
    setRefreshingHealth(true);
    try {
      const health = await fetchHealth();
      setHealthAdapters(health.adapters);
      setApiStatus(health.status);
    } catch {
      setApiStatus("offline");
    }
    setRefreshingHealth(false);
  };

  const handleRefreshHealth = () => {
    refreshHealth().catch(() => {
      // Handled inside refreshHealth
    });
  };

  const executeQuote = async (override?: {
    from?: string;
    to?: string;
    amount?: string;
    mode?: QuoteMode;
    rankBy?: RankBy;
    defiOnly?: boolean;
  }) => {
    const qAmount = (override?.amount ?? amount).trim();
    if (!qAmount || Number(qAmount) <= 0) {
      setError("Enter an amount greater than 0 to compute routes.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const request = buildQuoteRequest({
        from: override?.from ?? fromNode,
        to: override?.to ?? toNode,
        amount: qAmount,
        mode: override?.mode ?? mode,
        rankBy: override?.rankBy ?? rankBy,
        orderType,
        includeApprovalGas,
        defiOnly: override?.defiOnly ?? prefs.defiOnly,
        prefs,
      });

      const response = await fetchQuote(request);
      setQuoteResponse(response);
      setSelectedRouteId(response.routes[0]?.id ?? null);
      setRoutesExpanded(true);
      setApiStatus(
        response.telemetry.degradedAdapters.length > 0 ? "degraded" : "ok"
      );
      setLoading(false);
    } catch (error_) {
      const message =
        error_ instanceof Error ? error_.message : "Failed to compute routes";
      setError(message);
      setLoading(false);
    }
  };

  const triggerQuote = (override?: Parameters<typeof executeQuote>[0]) => {
    executeQuote(override).catch(() => {
      // Handled inside executeQuote
    });
  };

  const handleSwapDirection = () => {
    setFromNode(toNode);
    setToNode(fromNode);
    setSwapRotation((r) => r + 180);
    setSwapPulseKey((k) => k + 1);
  };

  const handleRankChange = (nextRank: RankBy) => {
    setRankBy(nextRank);
    if (quoteResponse && !loading) {
      triggerQuote({ rankBy: nextRank });
    }
  };

  const handlePresetClick = (preset: DemoPreset) => {
    setFromNode(preset.from);
    setToNode(preset.to);
    setAmount(preset.amount);
    setMode(preset.mode);
    const nextDefi = Boolean(preset.filters?.defiOnly);
    if (nextDefi !== prefs.defiOnly) {
      setPrefs({
        ...prefs,
        defiOnly: nextDefi,
      });
    }
    triggerQuote({
      from: preset.from,
      to: preset.to,
      amount: preset.amount,
      mode: preset.mode,
      defiOnly: nextDefi,
    });
  };

  const isQuoteStale = isResponseStale(
    quoteResponse,
    fromNode,
    toNode,
    amount,
    mode
  );

  const activeRoute =
    quoteResponse?.routes.find((r) => r.id === selectedRouteId) ??
    quoteResponse?.routes[0] ??
    null;

  const quoteSourceAsset = extractAssetFromNodeId(
    quoteResponse?.request.from ?? fromNode
  );
  const quoteTargetAsset = extractAssetFromNodeId(
    quoteResponse?.request.to ?? toNode
  );

  const ctaLabel = getCtaLabel(loading, Boolean(quoteResponse), isQuoteStale);

  const receiveMetaPill =
    activeRoute && !isQuoteStale ? (
      <span className="text-subtle-foreground shrink-0 font-mono text-xs tabular-nums">
        {activeRoute.steps.length}{" "}
        {activeRoute.steps.length === 1 ? "hop" : "hops"} ·{" "}
        {formatDuration(activeRoute.totalEstimatedSeconds)}
      </span>
    ) : null;

  return (
    <div className="bg-background flex min-h-svh flex-col">
      <Header
        apiStatus={apiStatus}
        degradedAdapters={quoteResponse?.telemetry.degradedAdapters ?? []}
        hasCustomSettings={checkHasCustomSettings(
          orderType,
          includeApprovalGas,
          prefs
        )}
        healthAdapters={healthAdapters}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenVenues={() => setVenuesOpen(true)}
        onRefreshHealth={handleRefreshHealth}
        refreshingHealth={refreshingHealth}
        venuesSummary={getVenuesSummary(prefs)}
      />

      <main className="mx-auto flex w-full max-w-[540px] flex-1 flex-col items-center px-4 pt-6 pb-16 sm:pt-12">
        <StrategyTabBar onChange={handleRankChange} rankBy={rankBy} />

        {/* Core Swap Sculpture */}
        <form
          className="flex w-full flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            triggerQuote();
          }}
        >
          <SwapLegCard
            activeModeTag="Exact spend"
            amount={amount}
            inactiveModeCta="Switch to exact spend"
            inputId="from-amount-input"
            isActiveLeg={mode === "exact-in"}
            isLoadingOutput={loading && mode === "exact-out"}
            isStaleOutput={isQuoteStale}
            key={`from-${swapPulseKey}`}
            label="Pay"
            meta={meta}
            nodeId={fromNode}
            onActivateLeg={() => {
              setMode("exact-in");
              if (activeRoute && !isQuoteStale) {
                setAmount(activeRoute.amountIn);
              }
            }}
            onAmountChange={setAmount}
            onNodeChange={setFromNode}
            pickerId="from-node"
            pickerLabel="source"
            pulseKey={swapPulseKey}
            quotedAmount={activeRoute?.amountIn}
          />

          {/* Floating Circular Swap Direction Button */}
          <div className="relative z-10 -my-3.5 flex justify-center">
            <button
              aria-label="Swap source and destination"
              className="bg-surface-well border-background text-muted-foreground hover:bg-surface-elevated hover:text-foreground focus-visible:ring-ring/50 flex size-11 cursor-pointer items-center justify-center rounded-full border-[5px] shadow-md transition-all duration-200 outline-none focus-visible:ring-2 active:scale-90"
              onClick={handleSwapDirection}
              type="button"
            >
              <ArrowDownIcon
                className="size-4 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
                style={{ transform: `rotate(${swapRotation}deg)` }}
              />
            </button>
          </div>

          <SwapLegCard
            activeModeTag="Exact receive"
            amount={amount}
            inactiveModeCta="Set exact receive"
            inputId="to-amount-input"
            isActiveLeg={mode === "exact-out"}
            isLoadingOutput={loading && mode === "exact-in"}
            isStaleOutput={isQuoteStale}
            key={`to-${swapPulseKey}`}
            label="Receive"
            meta={meta}
            nodeId={toNode}
            onActivateLeg={() => {
              setMode("exact-out");
              if (activeRoute && !isQuoteStale) {
                setAmount(activeRoute.amountOut);
              } else {
                setAmount("");
              }
            }}
            onAmountChange={setAmount}
            onNodeChange={setToNode}
            pickerId="to-node"
            pickerLabel="destination"
            pulseKey={swapPulseKey}
            quotedAmount={activeRoute?.amountOut}
            trailingFooter={receiveMetaPill}
          />

          {/* Primary Luminous Pill CTA */}
          <button
            className="bg-primary text-primary-foreground rk-cta-shadow focus-visible:ring-ring/60 focus-visible:ring-offset-background mt-3.5 flex h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full text-[16px] font-semibold tracking-tight transition-all duration-150 outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-offset-2 active:scale-[0.985] disabled:pointer-events-none disabled:opacity-55"
            disabled={loading}
            type="submit"
          >
            {loading ? <Spinner className="size-4" /> : null}
            <span>{ctaLabel}</span>
          </button>
        </form>

        <ResultsPanel
          activeRoute={activeRoute}
          error={error}
          loading={loading}
          onSelectRoute={setSelectedRouteId}
          onToggleExpanded={() => setRoutesExpanded((v) => !v)}
          quoteResponse={quoteResponse}
          routesExpanded={routesExpanded}
          sourceAsset={quoteSourceAsset}
          targetAsset={quoteTargetAsset}
        />

        {/* Subtle 1-click Demo Presets */}
        <section className="mt-8 flex w-full flex-col items-center gap-2.5">
          <span className="text-subtle-foreground flex items-center gap-1.5 text-[11px] font-medium tracking-wide uppercase">
            <ZapIcon className="size-3" />
            Quick Examples
          </span>
          <div className="flex flex-wrap justify-center gap-1.5">
            {meta.presets.map((preset) => (
              <button
                className="bg-surface-well border-border text-muted-foreground hover:border-foreground/15 hover:bg-surface-elevated/60 hover:text-foreground focus-visible:ring-ring/50 cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-150 outline-none focus-visible:ring-2 active:scale-95 disabled:opacity-45"
                disabled={loading}
                key={preset.id}
                onClick={() => handlePresetClick(preset)}
                type="button"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </section>
      </main>

      {/* Modals */}
      <VenuePreferencesDialog
        meta={meta}
        onChange={setPrefs}
        onOpenChange={setVenuesOpen}
        open={venuesOpen}
        prefs={prefs}
      />

      <SettingsDialog
        includeApprovalGas={includeApprovalGas}
        meta={meta}
        onIncludeApprovalGasChange={setIncludeApprovalGas}
        onOpenChange={setSettingsOpen}
        onOrderTypeChange={setOrderType}
        onPrefsChange={setPrefs}
        open={settingsOpen}
        orderType={orderType}
        prefs={prefs}
      />
    </div>
  );
};

export const Route = createFileRoute("/")({
  component: RouteExplorerPage,
});
