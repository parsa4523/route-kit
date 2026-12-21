import type { LiquidityGraph } from "../graph/builder";
import { formatDecimal, toDecimal } from "../math/decimal";
import type { Decimal } from "../math/decimal";
import type { EdgeQuote, GraphEdge, RankBy } from "../types";
import { computePathScore, findTopKRoutes } from "./dijkstra";
import type { CandidatePath, LiveQuoteLookup } from "./dijkstra";
import type { TelemetryTracker } from "./telemetry";
import type { PriceMap } from "./transfer";

export interface DynamicEdgeQuoteRequest {
  edge: GraphEdge;
  amountIn: Decimal;
}

export type BatchDynamicQuoter = (
  requests: DynamicEdgeQuoteRequest[]
) => Promise<Map<string, EdgeQuote | null>>;

export interface LazySPOptions {
  graph: LiquidityGraph;
  from: string;
  to: string;
  amountIn: Decimal;
  maxHops: number;
  maxRoutes: number;
  rankBy: RankBy;
  prices: PriceMap;
  batchQuote: BatchDynamicQuoter;
  telemetry: TelemetryTracker;
  maxRounds?: number;
}

export const makeEdgeQuoteCacheKey = (
  edgeId: string,
  amountIn: Decimal
): string => `${edgeId}@${amountIn.toPrecision(4)}`;

const scaleQuoteForNearbyAmount = (
  cached: EdgeQuote,
  requestedIn: Decimal
): EdgeQuote => {
  const cachedIn = toDecimal(cached.amountIn);
  if (cachedIn.lte(0)) {
    return cached;
  }
  const diffRatio = requestedIn.minus(cachedIn).abs().div(cachedIn);
  if (diffRatio.lte("0.05")) {
    const scale = requestedIn.div(cachedIn);
    const scaledOut = toDecimal(cached.amountOut).mul(scale);
    return {
      ...cached,
      amountIn: formatDecimal(requestedIn, 12),
      amountOut: formatDecimal(scaledOut, 12),
      effectiveRate: formatDecimal(scaledOut.div(requestedIn), 12),
    };
  }
  return cached;
};

const refreshPricesFromLiveQuotes = (
  pendingRequests: Map<string, DynamicEdgeQuoteRequest>,
  batchResults: Map<string, EdgeQuote | null>,
  prices: PriceMap,
  graph: LiquidityGraph
): void => {
  let updated = false;
  const stables = new Set(["USD", "USDT", "USDC"]);

  for (const [cacheKey, req] of pendingRequests.entries()) {
    const quote = batchResults.get(cacheKey);
    if (!quote || quote.source !== "live") {
      continue;
    }
    const rate = toDecimal(quote.effectiveRate);
    if (rate.lte(0)) {
      continue;
    }
    const aIn = req.edge.assetIn.toUpperCase();
    const aOut = req.edge.assetOut.toUpperCase();
    if (stables.has(aIn) && !stables.has(aOut)) {
      prices[aOut] = toDecimal(1).div(rate);
      updated = true;
    } else if (stables.has(aOut) && !stables.has(aIn)) {
      prices[aIn] = rate;
      updated = true;
    }
  }

  if (!updated) {
    return;
  }

  // Keep reference rates on unquoted DEX edges aligned with newly discovered live prices
  for (const edge of graph.edges.values()) {
    if (edge.kind !== "dex_swap") {
      continue;
    }
    const pIn = prices[edge.assetIn.toUpperCase()];
    const pOut = prices[edge.assetOut.toUpperCase()];
    if (pIn && pOut && pIn.gt(0) && pOut.gt(0)) {
      edge.referenceRate = formatDecimal(pIn.div(pOut), 12);
    }
  }
};

const collectPendingRequests = (
  candidates: CandidatePath[],
  maxRoutes: number,
  edgeCache: Map<string, EdgeQuote | null>
): Map<string, DynamicEdgeQuoteRequest> => {
  const pending = new Map<string, DynamicEdgeQuoteRequest>();
  const topSlice = candidates.slice(0, maxRoutes + 1);

  for (const candidate of topSlice) {
    for (let idx = 0; idx < candidate.edges.length; idx += 1) {
      const edge = candidate.edges[idx];
      const quote = candidate.quotes[idx];
      if (!edge || !quote || !edge.isDynamic) {
        continue;
      }
      const amountIn = toDecimal(quote.amountIn);
      const cacheKey = makeEdgeQuoteCacheKey(edge.id, amountIn);
      if (!edgeCache.has(cacheKey) && !pending.has(cacheKey)) {
        pending.set(cacheKey, { edge, amountIn });
      }
    }
  }
  return pending;
};

const verifyCandidate = (
  candidate: CandidatePath,
  amountIn: Decimal,
  rankBy: RankBy,
  prices: PriceMap,
  edgeCache: Map<string, EdgeQuote | null>,
  latestByEdgeId: Map<string, EdgeQuote | null>
): CandidatePath | null => {
  let currentAmt = amountIn;
  let totalSeconds = 0;
  const finalQuotes: EdgeQuote[] = [];
  let allLive = true;

  for (let idx = 0; idx < candidate.edges.length; idx += 1) {
    const edge = candidate.edges[idx];
    const fallbackQuote = candidate.quotes[idx];
    if (!edge || !fallbackQuote) {
      return null;
    }

    if (edge.isDynamic) {
      const key = makeEdgeQuoteCacheKey(edge.id, currentAmt);
      const cached = edgeCache.has(key)
        ? edgeCache.get(key)
        : latestByEdgeId.get(edge.id);

      if (cached === null) {
        return null;
      }
      const usedQuote = cached
        ? scaleQuoteForNearbyAmount(cached, currentAmt)
        : fallbackQuote;
      if (usedQuote.source !== "live") {
        allLive = false;
      }
      finalQuotes.push(usedQuote);
      currentAmt = toDecimal(usedQuote.amountOut);
      totalSeconds += usedQuote.estimatedSeconds;
    } else {
      finalQuotes.push(fallbackQuote);
      currentAmt = toDecimal(fallbackQuote.amountOut);
      totalSeconds += fallbackQuote.estimatedSeconds;
    }
  }

  const lastEdge = candidate.edges.at(-1);
  if (!lastEdge || currentAmt.lte(0)) {
    return null;
  }

  return {
    edges: candidate.edges,
    quotes: finalQuotes,
    amountIn,
    amountOut: currentAmt,
    totalEstimatedSeconds: totalSeconds,
    score: computePathScore(
      currentAmt,
      lastEdge.assetOut,
      totalSeconds,
      rankBy,
      prices,
      1
    ),
    allLive,
  };
};

const runLazyRound = async (
  round: number,
  maxRounds: number,
  options: LazySPOptions,
  edgeCache: Map<string, EdgeQuote | null>,
  latestByEdgeId: Map<string, EdgeQuote | null>,
  lookupLiveQuote: LiveQuoteLookup
): Promise<CandidatePath[]> => {
  options.telemetry.incrementLazyRound();

  const searchResult = findTopKRoutes({
    graph: options.graph,
    from: options.from,
    to: options.to,
    amountIn: options.amountIn,
    maxHops: options.maxHops,
    maxRoutes: options.maxRoutes + 2,
    rankBy: options.rankBy,
    prices: options.prices,
    lookupLiveQuote,
    optimistic: true,
  });

  options.telemetry.addEvaluatedPaths(searchResult.evaluatedStates);
  if (searchResult.candidates.length === 0) {
    return [];
  }

  const pendingRequests = collectPendingRequests(
    searchResult.candidates,
    options.maxRoutes,
    edgeCache
  );
  if (pendingRequests.size === 0) {
    return searchResult.candidates;
  }

  const batchResults = await options.batchQuote([...pendingRequests.values()]);
  for (const [cacheKey, req] of pendingRequests.entries()) {
    const liveQuote =
      batchResults.get(cacheKey) ?? batchResults.get(req.edge.id) ?? null;
    edgeCache.set(cacheKey, liveQuote);
    latestByEdgeId.set(req.edge.id, liveQuote);
  }
  refreshPricesFromLiveQuotes(
    pendingRequests,
    batchResults,
    options.prices,
    options.graph
  );

  if (round >= maxRounds) {
    const finalSearch = findTopKRoutes({
      graph: options.graph,
      from: options.from,
      to: options.to,
      amountIn: options.amountIn,
      maxHops: options.maxHops,
      maxRoutes: options.maxRoutes,
      rankBy: options.rankBy,
      prices: options.prices,
      lookupLiveQuote,
      optimistic: false,
    });
    options.telemetry.addEvaluatedPaths(finalSearch.evaluatedStates);

    // Hydrate any unquoted dynamic edges remaining in final top-K so stale estimates never sneak in
    const finalPending = collectPendingRequests(
      finalSearch.candidates,
      options.maxRoutes,
      edgeCache
    );
    if (finalPending.size > 0) {
      const finalBatch = await options.batchQuote([...finalPending.values()]);
      for (const [cacheKey, req] of finalPending.entries()) {
        const liveQuote =
          finalBatch.get(cacheKey) ?? finalBatch.get(req.edge.id) ?? null;
        edgeCache.set(cacheKey, liveQuote);
        latestByEdgeId.set(req.edge.id, liveQuote);
      }
      refreshPricesFromLiveQuotes(
        finalPending,
        finalBatch,
        options.prices,
        options.graph
      );
    }
    return finalSearch.candidates;
  }

  return await runLazyRound(
    round + 1,
    maxRounds,
    options,
    edgeCache,
    latestByEdgeId,
    lookupLiveQuote
  );
};

export const runBatchedLazySP = async (
  options: LazySPOptions
): Promise<{
  candidates: CandidatePath[];
  edgeCache: Map<string, EdgeQuote | null>;
}> => {
  const maxRounds = options.maxRounds ?? 3;
  const edgeCache = new Map<string, EdgeQuote | null>();
  const latestByEdgeId = new Map<string, EdgeQuote | null>();

  const lookupLiveQuote: LiveQuoteLookup = (edge, amountIn) => {
    if (!edge.isDynamic) {
      return null;
    }
    const exactKey = makeEdgeQuoteCacheKey(edge.id, amountIn);
    if (edgeCache.has(exactKey)) {
      const hit = edgeCache.get(exactKey) ?? null;
      return hit ? scaleQuoteForNearbyAmount(hit, amountIn) : null;
    }
    const fallbackHit = latestByEdgeId.get(edge.id);
    if (fallbackHit) {
      const cachedIn = toDecimal(fallbackHit.amountIn);
      if (amountIn.minus(cachedIn).abs().div(cachedIn).lte("0.03")) {
        return scaleQuoteForNearbyAmount(fallbackHit, amountIn);
      }
    }
    return null;
  };

  const latestCandidates = await runLazyRound(
    1,
    maxRounds,
    options,
    edgeCache,
    latestByEdgeId,
    lookupLiveQuote
  );

  const verifiedCandidates: CandidatePath[] = [];
  for (const candidate of latestCandidates) {
    const verified = verifyCandidate(
      candidate,
      options.amountIn,
      options.rankBy,
      options.prices,
      edgeCache,
      latestByEdgeId
    );
    if (verified) {
      verifiedCandidates.push(verified);
    }
  }

  verifiedCandidates.sort((a, b) => b.score - a.score);

  return {
    candidates: verifiedCandidates.slice(0, options.maxRoutes),
    edgeCache,
  };
};
