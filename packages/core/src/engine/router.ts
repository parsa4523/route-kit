import { formatUnits, parseUnits } from "viem";

import { BridgeAdapter } from "../adapters/bridges/across";
import { BitpinAdapter } from "../adapters/cex/bitpin";
import { KrakenAdapter } from "../adapters/cex/kraken";
import { PingiAdapter } from "../adapters/cex/pingi";
import type { CexAdapter } from "../adapters/cex/types";
import { WallexAdapter } from "../adapters/cex/wallex";
import type { AdapterRuntime, FetchLike } from "../adapters/circuit-breaker";
import { EvmClientRegistry } from "../adapters/evm/clients";
import type { EvmTransportFactory } from "../adapters/evm/clients";
import {
  batchQuoteEvmChain,
  resolveCustomErc20Token,
} from "../adapters/evm/multicall-quoter";
import type {
  CachedReserveState,
  EvmDexBatchItem,
} from "../adapters/evm/multicall-quoter";
import { MemoryCacheStore } from "../cache";
import { getRouteKitMeta } from "../data/meta";
import { buildLiquidityGraph, resolveFilters } from "../graph/builder";
import type { CustomTokenMetadata, ExchangeMarketData } from "../graph/builder";
import {
  getConstantProductAmountOut,
  getStablePoolAmountOut,
} from "../math/amm";
import {
  Decimal,
  HUNDRED,
  ONE,
  formatAssetAmount,
  formatDecimal,
  isPositive,
  toDecimal,
} from "../math/decimal";
import { InsufficientLiquidityError, walkOrderbook } from "../math/orderbook";
import { normalizeNodeId, quoteRequestSchema } from "../schemas";
import type {
  AdapterHealthStatus,
  CacheStore,
  EdgeQuote,
  EvmChainId,
  ExchangeId,
  FeeItem,
  GraphEdge,
  OrderType,
  OrderbookSnapshot,
  QuoteRequest,
  QuoteResponse,
  RouteConfidence,
  RouteKitMeta,
  RouteResult,
  RouteStep,
  RouteTag,
} from "../types";
import { isEvmChain } from "../types";
import type { CandidatePath } from "./dijkstra";
import {
  estimateSeedInputForExactOut,
  solveExactOutForPath,
} from "./exact-out";
import type { LocalPathEvalResult } from "./exact-out";
import { makeEdgeQuoteCacheKey, runBatchedLazySP } from "./lazy-sp";
import type { BatchDynamicQuoter, DynamicEdgeQuoteRequest } from "./lazy-sp";
import { TelemetryTracker } from "./telemetry";
import {
  convertAssetAmount,
  createPriceMap,
  evaluateEdgeEstimate,
  toUsdValue,
} from "./transfer";
import type { PriceMap } from "./transfer";

export interface RouteEngineOptions {
  cache?: CacheStore;
  fetchFn?: FetchLike;
  timeoutMs?: number;
  evmTransportFactory?: EvmTransportFactory;
  cexAdapters?: Partial<Record<ExchangeId, CexAdapter>>;
}

const collectUsdTickers = (
  exchangeData: Partial<Record<ExchangeId, ExchangeMarketData>>,
  liveOnly: boolean,
  overrides: Record<string, string>
): void => {
  const exchangeOrder: ExchangeId[] = ["kraken", "bitpin", "wallex", "pingi"];
  for (const ex of exchangeOrder) {
    const data = exchangeData[ex];
    if (!data) {
      continue;
    }
    for (const ticker of data.tickers) {
      if (liveOnly && ticker.source !== "live") {
        continue;
      }
      const base = ticker.base.toUpperCase();
      const quote = ticker.quote.toUpperCase();
      if (
        (quote === "USD" || quote === "USDT" || quote === "USDC") &&
        Number(ticker.last) > 0 &&
        !overrides[base]
      ) {
        overrides[base] = ticker.last;
      }
      if (base === "USDT" && quote === "EUR" && !overrides.EUR) {
        const eurPerUsdt = toDecimal(ticker.last);
        if (isPositive(eurPerUsdt)) {
          overrides.EUR = formatDecimal(ONE.div(eurPerUsdt), 6);
        }
      }
    }
  }
};

const collectIrtAverage = (
  exchangeData: Partial<Record<ExchangeId, ExchangeMarketData>>,
  liveOnly: boolean
): Decimal | null => {
  const samples: Decimal[] = [];
  for (const ex of ["bitpin", "wallex", "pingi"] as const) {
    const data = exchangeData[ex];
    if (!data) {
      continue;
    }
    const usdtIrt = data.tickers.find(
      (t) =>
        t.base === "USDT" &&
        t.quote === "IRT" &&
        (!liveOnly || t.source === "live")
    );
    if (usdtIrt && Number(usdtIrt.last) > 0) {
      samples.push(toDecimal(usdtIrt.last));
    }
  }
  if (samples.length === 0) {
    return null;
  }
  let sum = new Decimal(0);
  for (const sample of samples) {
    sum = sum.plus(sample);
  }
  return sum.div(samples.length);
};

const buildPriceOverridesFromMarkets = (
  exchangeData: Partial<Record<ExchangeId, ExchangeMarketData>>
): Record<string, string> => {
  const overrides: Record<string, string> = {};

  // Prefer live exchange tickers first so stale fallback snapshots never distort USD/IRT pricing
  collectUsdTickers(exchangeData, true, overrides);
  collectUsdTickers(exchangeData, false, overrides);

  const avgIrtPerUsd =
    collectIrtAverage(exchangeData, true) ??
    collectIrtAverage(exchangeData, false);

  if (avgIrtPerUsd && isPositive(avgIrtPerUsd)) {
    overrides.IRT = formatDecimal(ONE.div(avgIrtPerUsd), 10);
    for (const ex of ["bitpin", "wallex", "pingi"] as const) {
      const data = exchangeData[ex];
      if (!data) {
        continue;
      }
      for (const ticker of data.tickers) {
        const base = ticker.base.toUpperCase();
        if (
          ticker.source === "live" &&
          ticker.quote.toUpperCase() === "IRT" &&
          Number(ticker.last) > 0 &&
          !overrides[base]
        ) {
          overrides[base] = formatDecimal(
            toDecimal(ticker.last).div(avgIrtPerUsd),
            8
          );
        }
      }
    }
  }

  return overrides;
};

/**
 * Re-prices fallback-only tickers against the live PriceMap (with a conservative 0.4% spread)
 * without mutating shared static arrays, so degraded exchanges never hallucinate stale arbitrage.
 */
const repriceFallbackTickers = (
  exchangeData: Partial<Record<ExchangeId, ExchangeMarketData>>,
  prices: PriceMap
): void => {
  for (const data of Object.values(exchangeData)) {
    if (!data) {
      continue;
    }
    data.tickers = data.tickers.map((ticker) => {
      if (ticker.source !== "fallback") {
        return ticker;
      }
      const baseUsd = prices[ticker.base.toUpperCase()];
      const quoteUsd = prices[ticker.quote.toUpperCase()];
      if (
        !baseUsd ||
        !quoteUsd ||
        !isPositive(baseUsd) ||
        !isPositive(quoteUsd)
      ) {
        return ticker;
      }
      const mid = baseUsd.div(quoteUsd);
      return {
        ...ticker,
        bid: formatDecimal(mid.mul("0.996"), 8),
        ask: formatDecimal(mid.mul("1.004"), 8),
        last: formatDecimal(mid, 8),
      };
    });
  }
};

const quoteCexEdgeFromOrderbook = (
  edge: GraphEdge,
  amountIn: Decimal,
  book: OrderbookSnapshot,
  orderType: OrderType
): EdgeQuote | null => {
  if (!edge.tradeSide) {
    return null;
  }

  try {
    const walk = walkOrderbook({
      book,
      side: edge.tradeSide,
      amount: formatDecimal(amountIn, 12),
      mode: "exact-in",
      feeBps: edge.feeBps,
      orderType,
    });

    const fees: FeeItem[] = [];
    if (Number(walk.feeAmount) > 0) {
      fees.push({
        kind: "trading",
        label: `${edge.venue} ${orderType} fee`,
        amount: walk.feeAmount,
        asset: walk.feeAsset,
        rateBps: edge.feeBps,
      });
    }
    if (walk.priceImpactBps > 0) {
      const slippageInOut = toDecimal(walk.amountOut)
        .mul(walk.priceImpactBps)
        .div(10_000);
      fees.push({
        kind: "slippage",
        label: `Orderbook impact (${walk.levelsConsumed} levels)`,
        amount: formatDecimal(slippageInOut, 8),
        asset: edge.assetOut,
        rateBps: walk.priceImpactBps,
      });
    }

    return {
      edgeId: edge.id,
      amountIn: walk.amountIn,
      amountOut: walk.amountOut,
      effectiveRate: walk.effectiveRate,
      fees,
      priceImpactBps: walk.priceImpactBps,
      estimatedSeconds: edge.estimatedSeconds,
      source: book.source,
      warnings: walk.warnings,
      meta: {
        vwapPrice: walk.vwapPrice,
        midPrice: walk.midPrice,
        levelsConsumed: walk.levelsConsumed,
      },
    };
  } catch (error) {
    if (error instanceof InsufficientLiquidityError) {
      return null;
    }
    return null;
  }
};

const evaluateLocalEdgeForExactOut = (params: {
  edge: GraphEdge;
  seedQuote: EdgeQuote | undefined;
  amt: Decimal;
  orderType: OrderType;
  prices: PriceMap;
  fetchedOrderbooks: Map<string, OrderbookSnapshot>;
  fetchedReserves: Map<string, CachedReserveState>;
}): EdgeQuote | null => {
  const {
    edge,
    seedQuote,
    amt,
    orderType,
    prices,
    fetchedOrderbooks,
    fetchedReserves,
  } = params;

  if (edge.kind === "cex_trade") {
    const book = fetchedOrderbooks.get(edge.id);
    if (book) {
      return quoteCexEdgeFromOrderbook(edge, amt, book, orderType);
    }
  }

  if (edge.kind === "dex_swap") {
    const reserve = fetchedReserves.get(edge.id);
    if (reserve) {
      const zeroForOne = edge.assetIn === reserve.token0;
      const decIn = zeroForOne ? reserve.decimals0 : reserve.decimals1;
      const decOut = zeroForOne ? reserve.decimals1 : reserve.decimals0;
      const rawIn = parseUnits(formatDecimal(amt, decIn), decIn);
      const rawOut = reserve.stable
        ? getStablePoolAmountOut(
            rawIn,
            zeroForOne ? reserve.reserve0 : reserve.reserve1,
            zeroForOne ? reserve.reserve1 : reserve.reserve0,
            decIn,
            decOut,
            BigInt(reserve.feeBps)
          )
        : getConstantProductAmountOut(
            rawIn,
            zeroForOne ? reserve.reserve0 : reserve.reserve1,
            zeroForOne ? reserve.reserve1 : reserve.reserve0,
            BigInt(reserve.feeBps)
          );
      if (rawOut > 0n) {
        const outDec = toDecimal(formatUnits(rawOut, decOut));
        return {
          edgeId: edge.id,
          amountIn: formatDecimal(amt, 12),
          amountOut: formatDecimal(outDec, 12),
          effectiveRate: formatDecimal(outDec.div(amt), 12),
          fees: [],
          priceImpactBps: 0,
          estimatedSeconds: edge.estimatedSeconds,
          source: "live",
          warnings: [],
        };
      }
    }
  }

  if (
    (edge.kind === "dex_swap" || edge.kind === "bridge") &&
    seedQuote &&
    isPositive(toDecimal(seedQuote.effectiveRate))
  ) {
    const outDec = amt.mul(seedQuote.effectiveRate);
    return {
      ...seedQuote,
      amountIn: formatDecimal(amt, 12),
      amountOut: formatDecimal(outDec, 12),
    };
  }

  return evaluateEdgeEstimate(edge, amt, prices, false);
};

const evaluateLocalPath = (
  edges: GraphEdge[],
  candidateQuotes: EdgeQuote[],
  trialIn: Decimal,
  orderType: OrderType,
  prices: PriceMap,
  fetchedOrderbooks: Map<string, OrderbookSnapshot>,
  fetchedReserves: Map<string, CachedReserveState>
): LocalPathEvalResult | null => {
  let amt = trialIn;
  let totalSeconds = 0;
  const quotes: EdgeQuote[] = [];

  for (let idx = 0; idx < edges.length; idx += 1) {
    const edge = edges[idx];
    if (!edge) {
      return null;
    }
    const q = evaluateLocalEdgeForExactOut({
      edge,
      seedQuote: candidateQuotes[idx],
      amt,
      orderType,
      prices,
      fetchedOrderbooks,
      fetchedReserves,
    });
    if (!q) {
      return null;
    }
    quotes.push(q);
    amt = toDecimal(q.amountOut);
    totalSeconds += q.estimatedSeconds;
  }

  return { amountOut: amt, quotes, totalSeconds };
};

const findTagWinnerIds = (
  candidates: CandidatePath[],
  mode: "exact-in" | "exact-out"
): { cheapestId: string; fastestId: string } => {
  const [first] = candidates;
  if (!first) {
    return { cheapestId: "", fastestId: "" };
  }
  let bestCost = first;
  let bestFast = first;
  for (const c of candidates) {
    const betterCost =
      mode === "exact-in"
        ? c.amountOut.gt(bestCost.amountOut)
        : c.amountIn.lt(bestCost.amountIn);
    if (betterCost) {
      bestCost = c;
    }
    if (c.totalEstimatedSeconds < bestFast.totalEstimatedSeconds) {
      bestFast = c;
    }
  }
  return {
    cheapestId: bestCost.edges.map((e) => e.id).join("|"),
    fastestId: bestFast.edges.map((e) => e.id).join("|"),
  };
};

const formatRouteResult = (
  candidate: CandidatePath,
  rank: number,
  sourceAsset: string,
  targetAsset: string,
  prices: PriceMap,
  cheapestId: string,
  fastestId: string
): RouteResult => {
  const id = candidate.edges.map((e) => e.id).join("|");
  const tags: RouteTag[] = [];
  if (id === cheapestId) {
    tags.push("cheapest");
  }
  if (id === fastestId) {
    tags.push("fastest");
  }
  if (candidate.edges.length <= 2) {
    tags.push("direct");
  }

  let liveDynamicCount = 0;
  let totalDynamicCount = 0;
  let hasFallback = false;

  const steps: RouteStep[] = candidate.edges.map((edge, idx) => {
    const quote = candidate.quotes[idx];
    if (!quote) {
      throw new Error(`Missing quote for edge ${edge.id}`);
    }

    if (edge.isDynamic) {
      totalDynamicCount += 1;
      if (quote.source === "live") {
        liveDynamicCount += 1;
      }
    }
    if (quote.source === "fallback") {
      hasFallback = true;
    }

    const enrichedFees: FeeItem[] = quote.fees.map((fee) => {
      const normalized = convertAssetAmount(
        toDecimal(fee.amount),
        fee.asset,
        sourceAsset,
        prices
      );
      return {
        ...fee,
        amountInSourceUnit: formatAssetAmount(normalized, sourceAsset),
      };
    });

    return {
      edgeId: edge.id,
      kind: edge.kind,
      from: edge.from,
      to: edge.to,
      venue: edge.venue,
      protocol: edge.protocol,
      label: edge.label,
      amountIn: formatAssetAmount(quote.amountIn, edge.assetIn),
      amountOut: formatAssetAmount(quote.amountOut, edge.assetOut),
      assetIn: edge.assetIn,
      assetOut: edge.assetOut,
      effectiveRate: quote.effectiveRate,
      fees: enrichedFees,
      priceImpactBps: quote.priceImpactBps,
      estimatedSeconds: quote.estimatedSeconds,
      source: quote.source,
      warnings: quote.warnings,
      meta: quote.meta,
    };
  });

  const inUsd = toUsdValue(candidate.amountIn, sourceAsset, prices);
  const outUsd = toUsdValue(candidate.amountOut, targetAsset, prices);
  let marketImpliedFeePct = new Decimal(0);
  if (isPositive(inUsd)) {
    const rawPct = inUsd.minus(outUsd).div(inUsd).mul(HUNDRED);
    if (rawPct.gt(0)) {
      marketImpliedFeePct = rawPct;
    }
  }

  let explicitFeesInSource = new Decimal(0);
  for (const step of steps) {
    for (const fee of step.fees) {
      if (fee.amountInSourceUnit) {
        explicitFeesInSource = explicitFeesInSource.plus(
          toDecimal(fee.amountInSourceUnit)
        );
      }
    }
  }
  const explicitFeePct = isPositive(candidate.amountIn)
    ? explicitFeesInSource.div(candidate.amountIn).mul(HUNDRED)
    : new Decimal(0);

  const totalFeePct = explicitFeePct.gt(marketImpliedFeePct)
    ? explicitFeePct
    : marketImpliedFeePct;

  let confidence: RouteConfidence = "live";
  if (totalDynamicCount > 0 && liveDynamicCount === 0) {
    confidence = "estimated";
  } else if (hasFallback || liveDynamicCount < totalDynamicCount) {
    confidence = "partial";
  }

  const effectivePrice = isPositive(candidate.amountIn)
    ? candidate.amountOut.div(candidate.amountIn)
    : new Decimal(0);

  return {
    id,
    rank,
    tags,
    amountIn: formatAssetAmount(candidate.amountIn, sourceAsset),
    amountOut: formatAssetAmount(candidate.amountOut, targetAsset),
    effectivePrice: formatDecimal(effectivePrice, 10),
    totalFeePercent: formatDecimal(totalFeePct, 2),
    totalEstimatedSeconds: candidate.totalEstimatedSeconds,
    steps,
    confidence,
  };
};

export class RouteEngine {
  private readonly cache: CacheStore;
  private readonly fetchFn: FetchLike;
  private readonly timeoutMs: number;
  private readonly cexAdapters: Record<ExchangeId, CexAdapter>;
  private readonly evmRegistry: EvmClientRegistry;
  private readonly bridgeAdapter: BridgeAdapter;
  private readonly meta: RouteKitMeta;

  constructor(options: RouteEngineOptions = {}) {
    this.cache = options.cache ?? new MemoryCacheStore();
    this.fetchFn =
      options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 3500;
    this.cexAdapters = {
      wallex: options.cexAdapters?.wallex ?? new WallexAdapter(),
      bitpin: options.cexAdapters?.bitpin ?? new BitpinAdapter(),
      pingi: options.cexAdapters?.pingi ?? new PingiAdapter(),
      kraken: options.cexAdapters?.kraken ?? new KrakenAdapter(),
    };
    this.evmRegistry = new EvmClientRegistry(options.evmTransportFactory);
    this.bridgeAdapter = new BridgeAdapter();
    this.meta = getRouteKitMeta();
  }

  getMeta(): RouteKitMeta {
    return this.meta;
  }

  getHealth(): AdapterHealthStatus[] {
    return [
      this.cexAdapters.wallex.getHealth(),
      this.cexAdapters.bitpin.getHealth(),
      this.cexAdapters.pingi.getHealth(),
      this.cexAdapters.kraken.getHealth(),
      ...this.evmRegistry.getHealth(),
      this.bridgeAdapter.getHealth(),
    ];
  }

  private createBatchQuoter(params: {
    runtime: AdapterRuntime;
    prices: PriceMap;
    orderType: OrderType;
    includeApprovalGas: boolean;
    customTokenMap: Map<string, CustomTokenMetadata>;
    customRpcs?: Partial<Record<EvmChainId, string>>;
    fetchedOrderbooks: Map<string, OrderbookSnapshot>;
    fetchedReserves: Map<string, CachedReserveState>;
  }): BatchDynamicQuoter {
    const {
      runtime,
      prices,
      orderType,
      includeApprovalGas,
      customTokenMap,
      customRpcs,
      fetchedOrderbooks,
      fetchedReserves,
    } = params;

    return async (requests: DynamicEdgeQuoteRequest[]) => {
      const resultMap = new Map<string, EdgeQuote | null>();
      const dexByChain = new Map<EvmChainId, EvmDexBatchItem[]>();
      const cexRequests: { cacheKey: string; req: DynamicEdgeQuoteRequest }[] =
        [];
      const bridgeRequests: {
        cacheKey: string;
        req: DynamicEdgeQuoteRequest;
      }[] = [];

      for (const req of requests) {
        const cacheKey = makeEdgeQuoteCacheKey(req.edge.id, req.amountIn);
        if (
          req.edge.kind === "dex_swap" &&
          req.edge.chainId &&
          isEvmChain(req.edge.chainId)
        ) {
          const list = dexByChain.get(req.edge.chainId) ?? [];
          list.push({ cacheKey, edge: req.edge, amountIn: req.amountIn });
          dexByChain.set(req.edge.chainId, list);
        } else if (req.edge.kind === "cex_trade") {
          cexRequests.push({ cacheKey, req });
        } else if (req.edge.kind === "bridge") {
          bridgeRequests.push({ cacheKey, req });
        }
      }

      const tasks: Promise<void>[] = [];

      for (const [chain, items] of dexByChain.entries()) {
        tasks.push(
          (async () => {
            const chainQuotes = await batchQuoteEvmChain({
              chain,
              items,
              registry: this.evmRegistry,
              runtime,
              prices,
              includeApprovalGas,
              customTokens: customTokenMap,
              customRpcUrl: customRpcs?.[chain],
              reserveCache: fetchedReserves,
            });
            for (const [k, v] of chainQuotes.entries()) {
              resultMap.set(k, v);
            }
          })()
        );
      }

      for (const { cacheKey, req } of cexRequests) {
        tasks.push(
          (async () => {
            const { edge, amountIn } = req;
            if (
              !edge.exchangeId ||
              !edge.pair ||
              !edge.baseAsset ||
              !edge.quoteAsset
            ) {
              resultMap.set(cacheKey, null);
              return;
            }
            if (edge.source === "fallback") {
              const fallback = evaluateEdgeEstimate(
                edge,
                amountIn,
                prices,
                false
              );
              resultMap.set(
                cacheKey,
                fallback
                  ? {
                      ...fallback,
                      source: "fallback",
                      warnings: [
                        ...fallback.warnings,
                        `${edge.venue} live market feed unavailable; using re-priced fallback estimate.`,
                      ],
                    }
                  : null
              );
              return;
            }
            const adapter = this.cexAdapters[edge.exchangeId];
            const book = await adapter.fetchOrderbook(
              edge.pair,
              edge.baseAsset,
              edge.quoteAsset,
              runtime
            );
            if (!book) {
              const fallback = evaluateEdgeEstimate(
                edge,
                amountIn,
                prices,
                false
              );
              resultMap.set(
                cacheKey,
                fallback
                  ? {
                      ...fallback,
                      source: "fallback",
                      warnings: [
                        ...fallback.warnings,
                        `${edge.venue} orderbook unavailable; using ticker fallback.`,
                      ],
                    }
                  : null
              );
              return;
            }
            fetchedOrderbooks.set(edge.id, book);
            resultMap.set(
              cacheKey,
              quoteCexEdgeFromOrderbook(edge, amountIn, book, orderType)
            );
          })()
        );
      }

      for (const { cacheKey, req } of bridgeRequests) {
        tasks.push(
          (async () => {
            const quote = await this.bridgeAdapter.quoteBridge(
              req.edge,
              req.amountIn,
              prices,
              runtime
            );
            resultMap.set(cacheKey, quote);
          })()
        );
      }

      await Promise.all(tasks);
      return resultMap;
    };
  }

  async quote(rawRequest: QuoteRequest): Promise<QuoteResponse> {
    const parsedReq = quoteRequestSchema.parse(rawRequest);
    const telemetry = new TelemetryTracker();
    const runtime: AdapterRuntime = {
      cache: this.cache,
      fetchFn: this.fetchFn,
      telemetry,
      timeoutMs: this.timeoutMs,
    };

    const fromNode = normalizeNodeId(parsedReq.from);
    const toNode = normalizeNodeId(parsedReq.to);
    const filters = resolveFilters(parsedReq.filters, fromNode, toNode);

    const exchangeData: Partial<Record<ExchangeId, ExchangeMarketData>> = {};
    if (!filters.defiOnly && filters.exchanges.size > 0) {
      await Promise.all(
        [...filters.exchanges].map(async (exchange) => {
          const adapter = this.cexAdapters[exchange];
          const [tickers, networks] = await Promise.all([
            adapter.fetchMarkets(runtime),
            adapter.fetchNetworks(runtime),
          ]);
          exchangeData[exchange] = { tickers, networks };
        })
      );
    }

    const priceOverrides = buildPriceOverridesFromMarkets(exchangeData);
    let prices = createPriceMap(priceOverrides);
    repriceFallbackTickers(exchangeData, prices);

    const customEndpoints = [fromNode, toNode].filter(
      (ep) =>
        ep.venueKind === "wallet" && ep.isCustomErc20 && isEvmChain(ep.venueId)
    );
    const customTokens = await Promise.all(
      customEndpoints.map((ep) =>
        resolveCustomErc20Token({
          chain: ep.venueId as EvmChainId,
          address: ep.asset as `0x${string}`,
          registry: this.evmRegistry,
          runtime,
          prices,
          customRpcUrl: parsedReq.customRpcs?.[ep.venueId as EvmChainId],
        })
      )
    );

    const customTokenMap = new Map<string, CustomTokenMetadata>();
    for (const meta of customTokens) {
      customTokenMap.set(`${meta.chain}:${meta.address.toLowerCase()}`, meta);
      if (meta.usdPrice) {
        priceOverrides[meta.address.toUpperCase()] = meta.usdPrice;
      }
    }
    if (customTokens.length > 0) {
      prices = createPriceMap(priceOverrides);
    }

    const graph = buildLiquidityGraph({
      fromNode,
      toNode,
      filters,
      orderType: parsedReq.orderType,
      userFeeTiers: parsedReq.userFeeTiers,
      exchangeData,
      prices,
      customTokens,
    });

    const fetchedOrderbooks = new Map<string, OrderbookSnapshot>();
    const fetchedReserves = new Map<string, CachedReserveState>();
    const batchQuote = this.createBatchQuoter({
      runtime,
      prices,
      orderType: parsedReq.orderType,
      includeApprovalGas: parsedReq.includeApprovalGas,
      customTokenMap,
      customRpcs: parsedReq.customRpcs,
      fetchedOrderbooks,
      fetchedReserves,
    });

    const requestedAmount = toDecimal(parsedReq.amount);
    let finalCandidates: CandidatePath[] = [];

    if (parsedReq.mode === "exact-in") {
      const lazyResult = await runBatchedLazySP({
        graph,
        from: fromNode.id,
        to: toNode.id,
        amountIn: requestedAmount,
        maxHops: parsedReq.maxHops,
        maxRoutes: parsedReq.maxRoutes,
        rankBy: parsedReq.rankBy,
        prices,
        batchQuote,
        telemetry,
      });
      finalCandidates = lazyResult.candidates;
    } else {
      const seedInput = estimateSeedInputForExactOut(
        graph,
        fromNode.id,
        toNode.id,
        requestedAmount,
        prices
      );

      if (isPositive(seedInput)) {
        const discovery = await runBatchedLazySP({
          graph,
          from: fromNode.id,
          to: toNode.id,
          amountIn: seedInput,
          maxHops: parsedReq.maxHops,
          maxRoutes: parsedReq.maxRoutes,
          rankBy: parsedReq.rankBy,
          prices,
          batchQuote,
          telemetry,
        });

        const solved = await Promise.all(
          discovery.candidates.map((candidate) =>
            solveExactOutForPath({
              edges: candidate.edges,
              targetAmountOut: requestedAmount,
              sourceAsset: fromNode.asset,
              targetAsset: toNode.asset,
              prices,
              rankBy: parsedReq.rankBy,
              verifyLive: batchQuote,
              evaluateLocal: (edges, trialIn) =>
                evaluateLocalPath(
                  edges,
                  candidate.quotes,
                  trialIn,
                  parsedReq.orderType,
                  prices,
                  fetchedOrderbooks,
                  fetchedReserves
                ),
            })
          )
        );

        finalCandidates = solved.filter(
          (item): item is CandidatePath => item !== null
        );
        if (parsedReq.rankBy === "cheapest") {
          finalCandidates.sort((a, b) => a.amountIn.cmp(b.amountIn));
        } else {
          finalCandidates.sort((a, b) => b.score - a.score);
        }
      }
    }

    const { cheapestId, fastestId } = findTagWinnerIds(
      finalCandidates,
      parsedReq.mode
    );

    const routes = finalCandidates
      .slice(0, parsedReq.maxRoutes)
      .map((candidate, idx) =>
        formatRouteResult(
          candidate,
          idx + 1,
          fromNode.asset,
          toNode.asset,
          prices,
          cheapestId,
          fastestId
        )
      );

    return {
      request: {
        from: fromNode.id,
        to: toNode.id,
        amount: parsedReq.amount,
        mode: parsedReq.mode,
        rankBy: parsedReq.rankBy,
        orderType: parsedReq.orderType,
      },
      routes,
      telemetry: telemetry.snapshot(),
      timestamp: new Date().toISOString(),
    };
  }
}

export const createRouteEngine = (options?: RouteEngineOptions): RouteEngine =>
  new RouteEngine(options);
