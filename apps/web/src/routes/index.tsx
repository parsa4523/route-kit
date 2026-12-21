import { EVM_CHAIN_IDS, getRouteKitMeta } from "@route-kit/core";
import type {
  DemoPreset,
  EvmChainId,
  ExchangeId,
  OrderType,
  QuoteMode,
  QuoteResponse,
  RankBy,
  RouteKitMeta,
} from "@route-kit/core";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@route-kit/ui/components/alert";
import { Badge } from "@route-kit/ui/components/badge";
import { Button } from "@route-kit/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@route-kit/ui/components/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@route-kit/ui/components/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@route-kit/ui/components/empty";
import { Field, FieldGroup, FieldLabel } from "@route-kit/ui/components/field";
import { Input } from "@route-kit/ui/components/input";
import { Separator } from "@route-kit/ui/components/separator";
import { Skeleton } from "@route-kit/ui/components/skeleton";
import { Spinner } from "@route-kit/ui/components/spinner";
import { Switch } from "@route-kit/ui/components/switch";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@route-kit/ui/components/toggle-group";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  ArrowUpDownIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CompassIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import Header from "@/components/header";
import { NodePicker } from "@/components/node-picker";
import { RouteCard } from "@/components/route-card";
import { TelemetryStrip } from "@/components/telemetry-strip";
import { VenuePreferences } from "@/components/venue-preferences";
import { fetchHealth, fetchMeta, fetchQuote } from "@/lib/api";
import {
  extractAssetFromNodeId,
  loadVenuePreferences,
  saveVenuePreferences,
} from "@/lib/format";
import type { SavedVenuePreferences } from "@/lib/format";

const RouteExplorerPage = () => {
  const [meta, setMeta] = useState<RouteKitMeta>(() => getRouteKitMeta());
  const [apiStatus, setApiStatus] = useState<
    "ok" | "degraded" | "offline" | "loading"
  >("loading");

  const [fromNode, setFromNode] = useState("bank:IRT");
  const [toNode, setToNode] = useState("wallet:base:ETH");
  const [amount, setAmount] = useState("50000000");
  const [mode, setMode] = useState<QuoteMode>("exact-in");
  const [rankBy, setRankBy] = useState<RankBy>("cheapest");
  const [orderType, setOrderType] = useState<OrderType>("taker");
  const [includeApprovalGas, setIncludeApprovalGas] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [prefs, setPrefs] = useState<SavedVenuePreferences>(() =>
    loadVenuePreferences()
  );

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
      } catch {
        if (active) {
          setApiStatus("offline");
        }
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  const executeQuote = async (override?: {
    from: string;
    to: string;
    amount: string;
    mode: QuoteMode;
    defiOnly?: boolean;
  }) => {
    const qFrom = override?.from ?? fromNode;
    const qTo = override?.to ?? toNode;
    const qAmount = override?.amount ?? amount;
    const qMode = override?.mode ?? mode;
    const qDefiOnly = override?.defiOnly ?? prefs.defiOnly;

    setLoading(true);
    setError(null);

    try {
      const cleanedRpcs: Partial<Record<EvmChainId, string>> = {};
      for (const chain of EVM_CHAIN_IDS) {
        const url = prefs.customRpcs[chain]?.trim();
        if (url) {
          cleanedRpcs[chain] = url;
        }
      }

      const cleanedFeeTiers = Object.fromEntries(
        Object.entries(prefs.userFeeTiers).filter(
          ([, tier]) =>
            tier !== undefined &&
            (tier.makerBps !== undefined || tier.takerBps !== undefined)
        )
      );

      const response = await fetchQuote({
        from: qFrom,
        to: qTo,
        amount: qAmount,
        mode: qMode,
        rankBy,
        orderType,
        includeApprovalGas,
        filters: {
          defiOnly: qDefiOnly,
          includeExchanges: qDefiOnly ? [] : prefs.exchanges,
          includeChains: prefs.chains,
          includeDexes: prefs.dexes,
          includeBridges: prefs.bridges,
        },
        userFeeTiers:
          Object.keys(cleanedFeeTiers).length > 0 ? cleanedFeeTiers : undefined,
        customRpcs:
          Object.keys(cleanedRpcs).length > 0 ? cleanedRpcs : undefined,
      });

      setQuoteResponse(response);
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

  const handleSwapDirection = () => {
    setFromNode(toNode);
    setToNode(fromNode);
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
    void executeQuote({
      from: preset.from,
      to: preset.to,
      amount: preset.amount,
      mode: preset.mode,
      defiOnly: nextDefi,
    });
  };

  const handleFeeTierChange = (
    exchange: ExchangeId,
    field: "makerBps" | "takerBps",
    raw: string
  ) => {
    const trimmed = raw.trim();
    const num = trimmed === "" ? undefined : Number(trimmed);
    const current = prefs.userFeeTiers[exchange] ?? {};
    setPrefs({
      ...prefs,
      userFeeTiers: {
        ...prefs.userFeeTiers,
        [exchange]: {
          ...current,
          [field]:
            num !== undefined && Number.isFinite(num) && num >= 0
              ? num
              : undefined,
        },
      },
    });
  };

  const sourceAsset = extractAssetFromNodeId(
    quoteResponse?.request.from ?? fromNode
  );
  const targetAsset = extractAssetFromNodeId(
    quoteResponse?.request.to ?? toNode
  );

  return (
    <div className="bg-background flex min-h-svh flex-col">
      <Header apiStatus={apiStatus} />

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
        {/* Hero & Demo Presets */}
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
              Multi-Venue CeFi + DeFi Route Optimizer
            </h1>
            <p className="text-muted-foreground max-w-3xl text-sm">
              Compare exact all-in costs across fiat rails, live L2 CEX
              orderbooks, per-network withdrawal fees, direct Multicall3 EVM DEX
              pools, L2 L1-data gas, and cross-chain bridges.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground flex items-center gap-1 text-xs font-medium">
              <ZapIcon className="size-3.5" />
              Demo Presets:
            </span>
            {meta.presets.map((preset) => (
              <Button
                disabled={loading}
                key={preset.id}
                onClick={() => handlePresetClick(preset)}
                size="xs"
                type="button"
                variant="outline"
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </section>

        {/* Main 2-column workspace */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[400px_1fr]">
          {/* Left column: Quote Builder + Preferences */}
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Route Quote</CardTitle>
                <CardDescription>
                  Select any Bank, CEX, or On-Chain Wallet source and
                  destination.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  className="flex flex-col gap-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void executeQuote();
                  }}
                >
                  <FieldGroup>
                    <NodePicker
                      id="from-node"
                      label="From"
                      meta={meta}
                      onChange={setFromNode}
                      value={fromNode}
                    />

                    <div className="flex justify-center">
                      <Button
                        aria-label="Swap source and destination"
                        onClick={handleSwapDirection}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        <ArrowUpDownIcon data-icon="inline-start" />
                        Swap Direction
                      </Button>
                    </div>

                    <NodePicker
                      id="to-node"
                      label="To"
                      meta={meta}
                      onChange={setToNode}
                      value={toNode}
                    />

                    <Field>
                      <FieldLabel>Query Mode</FieldLabel>
                      <ToggleGroup
                        className="w-full"
                        onValueChange={(vals) => {
                          const first = vals[0] as QuoteMode | undefined;
                          if (first) {
                            setMode(first);
                          }
                        }}
                        spacing={0}
                        value={[mode]}
                        variant="outline"
                      >
                        <ToggleGroupItem className="flex-1" value="exact-in">
                          Exact-In (Spend)
                        </ToggleGroupItem>
                        <ToggleGroupItem className="flex-1" value="exact-out">
                          Exact-Out (Receive)
                        </ToggleGroupItem>
                      </ToggleGroup>
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="quote-amount">
                        {mode === "exact-in"
                          ? `Amount to Spend (${extractAssetFromNodeId(fromNode)})`
                          : `Exact Amount to Receive (${extractAssetFromNodeId(toNode)})`}
                      </FieldLabel>
                      <Input
                        id="quote-amount"
                        inputMode="decimal"
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder="50000000"
                        required
                        value={amount}
                      />
                    </Field>
                  </FieldGroup>

                  <Button className="w-full" disabled={loading} type="submit">
                    {loading ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <SearchIcon data-icon="inline-start" />
                    )}
                    {loading ? "Finding Optimal Routes..." : "Find Best Routes"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <VenuePreferences meta={meta} onChange={setPrefs} prefs={prefs} />

            {/* Collapsible Advanced Settings */}
            <Card>
              <Collapsible onOpenChange={setAdvancedOpen} open={advancedOpen}>
                <CardHeader>
                  <CollapsibleTrigger
                    render={
                      <Button
                        className="w-full justify-between px-0"
                        type="button"
                        variant="ghost"
                      />
                    }
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <SlidersHorizontalIcon className="size-4" />
                      Advanced Settings
                    </span>
                    {advancedOpen ? (
                      <ChevronUpIcon data-icon="inline-end" />
                    ) : (
                      <ChevronDownIcon data-icon="inline-end" />
                    )}
                  </CollapsibleTrigger>
                </CardHeader>

                <CollapsibleContent>
                  <CardContent className="flex flex-col gap-4 pt-2">
                    <Field>
                      <FieldLabel>Rank Routes By</FieldLabel>
                      <ToggleGroup
                        className="w-full"
                        onValueChange={(vals) => {
                          const first = vals[0] as RankBy | undefined;
                          if (first) {
                            setRankBy(first);
                          }
                        }}
                        spacing={0}
                        value={[rankBy]}
                        variant="outline"
                      >
                        <ToggleGroupItem className="flex-1" value="cheapest">
                          Cheapest
                        </ToggleGroupItem>
                        <ToggleGroupItem className="flex-1" value="fastest">
                          Fastest
                        </ToggleGroupItem>
                        <ToggleGroupItem className="flex-1" value="balanced">
                          Balanced
                        </ToggleGroupItem>
                      </ToggleGroup>
                    </Field>

                    <Field>
                      <FieldLabel>CEX Order Execution</FieldLabel>
                      <ToggleGroup
                        className="w-full"
                        onValueChange={(vals) => {
                          const first = vals[0] as OrderType | undefined;
                          if (first) {
                            setOrderType(first);
                          }
                        }}
                        spacing={0}
                        value={[orderType]}
                        variant="outline"
                      >
                        <ToggleGroupItem className="flex-1" value="taker">
                          Taker (L2 Walk)
                        </ToggleGroupItem>
                        <ToggleGroupItem className="flex-1" value="maker">
                          Maker (Limit)
                        </ToggleGroupItem>
                      </ToggleGroup>
                    </Field>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-col">
                        <span className="text-xs font-medium">
                          Include ERC-20 Approval Gas
                        </span>
                        <span className="text-muted-foreground text-xs">
                          Add first-time token approval gas (~48k gas)
                        </span>
                      </div>
                      <Switch
                        checked={includeApprovalGas}
                        onCheckedChange={setIncludeApprovalGas}
                      />
                    </div>

                    <Separator />

                    <div className="flex flex-col gap-2">
                      <span className="text-muted-foreground text-xs font-medium">
                        Custom Exchange Fee Tiers (bps)
                      </span>
                      <div className="flex flex-col gap-2">
                        {meta.exchanges.map((ex) => (
                          <div
                            className="grid grid-cols-[1fr_76px_76px] items-center gap-2 text-xs"
                            key={ex.id}
                          >
                            <span>{ex.name}</span>
                            <Input
                              inputMode="numeric"
                              onChange={(e) =>
                                handleFeeTierChange(
                                  ex.id,
                                  "takerBps",
                                  e.target.value
                                )
                              }
                              placeholder={`T ${ex.defaultTakerBps}`}
                              value={prefs.userFeeTiers[ex.id]?.takerBps ?? ""}
                            />
                            <Input
                              inputMode="numeric"
                              onChange={(e) =>
                                handleFeeTierChange(
                                  ex.id,
                                  "makerBps",
                                  e.target.value
                                )
                              }
                              placeholder={`M ${ex.defaultMakerBps}`}
                              value={prefs.userFeeTiers[ex.id]?.makerBps ?? ""}
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    <Separator />

                    <div className="flex flex-col gap-2">
                      <span className="text-muted-foreground text-xs font-medium">
                        Custom EVM RPC URLs (optional)
                      </span>
                      <div className="flex flex-col gap-2">
                        {EVM_CHAIN_IDS.map((chain) => (
                          <Input
                            key={chain}
                            onChange={(e) =>
                              setPrefs({
                                ...prefs,
                                customRpcs: {
                                  ...prefs.customRpcs,
                                  [chain]: e.target.value,
                                },
                              })
                            }
                            placeholder={`${chain} RPC (https://...)`}
                            value={prefs.customRpcs[chain] ?? ""}
                          />
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </CollapsibleContent>
              </Collapsible>
            </Card>
          </div>

          {/* Right column: Results Panel */}
          <div className="flex flex-col gap-4">
            {error ? (
              <Alert variant="destructive">
                <AlertCircleIcon />
                <AlertTitle>Quote Error</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            {loading ? (
              <div className="flex flex-col gap-4">
                <Card>
                  <CardHeader>
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-4 w-72" />
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <Skeleton className="h-10 w-full" />
                    <div className="grid grid-cols-3 gap-2">
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-12 w-full" />
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <Skeleton className="h-5 w-40" />
                  </CardHeader>
                  <CardContent>
                    <Skeleton className="h-16 w-full" />
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {!loading && quoteResponse ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">
                      Ranked Routes ({quoteResponse.routes.length})
                    </h2>
                    <Badge variant="outline">
                      {quoteResponse.request.mode}
                    </Badge>
                    <Badge variant="outline">
                      {quoteResponse.request.rankBy}
                    </Badge>
                    <Badge variant="outline">
                      {quoteResponse.request.orderType}
                    </Badge>
                  </div>
                  <span className="text-muted-foreground font-mono text-xs">
                    {quoteResponse.request.from} -&gt;{" "}
                    {quoteResponse.request.to}
                  </span>
                </div>

                {quoteResponse.routes.length === 0 ? (
                  <Empty className="border">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <CompassIcon />
                      </EmptyMedia>
                      <EmptyTitle>No viable routes found</EmptyTitle>
                      <EmptyDescription>
                        Try enabling additional exchanges, transit chains, or
                        bridges in &ldquo;My Accounts &amp; Venues&rdquo;.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <div className="flex flex-col gap-4">
                    {quoteResponse.routes.map((route, idx) => (
                      <RouteCard
                        defaultExpanded={idx === 0}
                        key={route.id}
                        mode={quoteResponse.request.mode}
                        route={route}
                        sourceAsset={sourceAsset}
                        targetAsset={targetAsset}
                      />
                    ))}
                  </div>
                )}

                <TelemetryStrip telemetry={quoteResponse.telemetry} />
              </>
            ) : null}

            {!loading && !quoteResponse && !error ? (
              <Empty className="border py-16">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CompassIcon />
                  </EmptyMedia>
                  <EmptyTitle>Ready to optimize your transfer route</EmptyTitle>
                  <EmptyDescription>
                    Pick a 1-click Demo Preset above or configure your source,
                    destination, and active exchange accounts to run Batched
                    LazySP across live CEX orderbooks and Multicall3 EVM pools.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
};

export const Route = createFileRoute("/")({
  component: RouteExplorerPage,
});
