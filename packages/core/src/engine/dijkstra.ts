import type { LiquidityGraph } from "../graph/builder";
import { isPositive, toDecimal } from "../math/decimal";
import type { Decimal } from "../math/decimal";
import type { EdgeQuote, GraphEdge, RankBy } from "../types";
import { evaluateEdgeEstimate, toUsdValue } from "./transfer";
import type { PriceMap } from "./transfer";

export interface CandidatePath {
  edges: GraphEdge[];
  quotes: EdgeQuote[];
  amountIn: Decimal;
  amountOut: Decimal;
  totalEstimatedSeconds: number;
  score: number;
  allLive: boolean;
}

export type LiveQuoteLookup = (
  edge: GraphEdge,
  amountIn: Decimal
) => EdgeQuote | null;

export interface TopKSearchOptions {
  graph: LiquidityGraph;
  from: string;
  to: string;
  amountIn: Decimal;
  maxHops: number;
  maxRoutes: number;
  rankBy: RankBy;
  prices: PriceMap;
  lookupLiveQuote?: LiveQuoteLookup;
  /** Multiplicative penalty applied to primary venue/bridge edges across iterations (default 1.08) */
  diversityPenalty?: number;
  /** Whether to use optimistic bounds for unquoted dynamic edges (default true) */
  optimistic?: boolean;
}

interface SearchState {
  nodeId: string;
  amount: Decimal;
  hops: number;
  seconds: number;
  penaltyFactor: number;
  score: number;
  edges: GraphEdge[];
  quotes: EdgeQuote[];
  visited: Set<string>;
  departedAssets: Set<string>;
}

const PENALTY_DEFAULT = 1.08;
const MAX_SEARCH_STATES = 1500;

export const computePathScore = (
  amountOut: Decimal,
  assetOut: string,
  totalSeconds: number,
  rankBy: RankBy,
  prices: PriceMap,
  penaltyFactor = 1
): number => {
  const outUsd = toUsdValue(amountOut, assetOut, prices).toNumber();
  if (outUsd <= 0 || !Number.isFinite(outUsd)) {
    return 0;
  }

  let timeFactor = 1 / (1 + totalSeconds / 600_000);
  if (rankBy === "fastest") {
    timeFactor = 1 / (1 + totalSeconds / 120);
  } else if (rankBy === "balanced") {
    timeFactor = 1 / (1 + totalSeconds / 7200);
  }

  return (outUsd * timeFactor) / penaltyFactor;
};

const getPrimaryPenaltyKeys = (edges: GraphEdge[]): string[] => {
  const keys = new Set<string>();
  for (const edge of edges) {
    if (edge.exchangeId) {
      keys.add(`cex:${edge.exchangeId}`);
    }
    if (edge.bridgeId) {
      keys.add(
        `bridge:${edge.bridgeId}:${edge.chainId ?? ""}:${edge.toChainId ?? ""}`
      );
    }
    if (edge.dexProtocol && edge.chainId) {
      keys.add(`dex:${edge.chainId}:${edge.dexProtocol}`);
    }
    if (edge.kind === "cex_withdraw" && edge.chainId) {
      keys.add(`withdraw:${edge.exchangeId ?? ""}:${edge.chainId}`);
    }
  }
  return [...keys];
};

const getEdgePenaltyMultiplier = (
  edge: GraphEdge,
  penalties: Map<string, number>
): number => {
  let factor = 1;
  if (edge.exchangeId) {
    factor = Math.max(factor, penalties.get(`cex:${edge.exchangeId}`) ?? 1);
  }
  if (edge.bridgeId) {
    const key = `bridge:${edge.bridgeId}:${edge.chainId ?? ""}:${edge.toChainId ?? ""}`;
    factor = Math.max(factor, penalties.get(key) ?? 1);
  }
  if (edge.dexProtocol && edge.chainId) {
    const key = `dex:${edge.chainId}:${edge.dexProtocol}`;
    factor = Math.max(factor, penalties.get(key) ?? 1);
  }
  if (edge.kind === "cex_withdraw" && edge.chainId) {
    const key = `withdraw:${edge.exchangeId ?? ""}:${edge.chainId}`;
    factor = Math.max(factor, penalties.get(key) ?? 1);
  }
  return factor;
};

const pathSignature = (edges: GraphEdge[]): string =>
  edges.map((e) => e.id).join("->");

const popBestState = (queue: SearchState[]): SearchState | undefined => {
  let bestIdx = 0;
  for (let i = 1; i < queue.length; i += 1) {
    const candidate = queue[i];
    const currentBest = queue[bestIdx];
    if (candidate && currentBest && candidate.score > currentBest.score) {
      bestIdx = i;
    }
  }
  const [picked] = queue.splice(bestIdx, 1);
  return picked;
};

const evaluateTargetCandidate = (
  current: SearchState,
  amountIn: Decimal,
  startAsset: string,
  rankBy: RankBy,
  prices: PriceMap,
  excludedSignatures: Set<string>,
  bestTarget: CandidatePath | null
): CandidatePath | null => {
  const sig = pathSignature(current.edges);
  if (excludedSignatures.has(sig)) {
    return bestTarget;
  }
  const lastEdge = current.edges.at(-1);
  const trueScore = computePathScore(
    current.amount,
    lastEdge?.assetOut ?? startAsset,
    current.seconds,
    rankBy,
    prices,
    current.penaltyFactor
  );
  if (bestTarget && trueScore <= bestTarget.score) {
    return bestTarget;
  }
  const allLive = current.edges.every(
    (edge, idx) => !edge.isDynamic || current.quotes[idx]?.source === "live"
  );
  return {
    edges: current.edges,
    quotes: current.quotes,
    amountIn,
    amountOut: current.amount,
    totalEstimatedSeconds: current.seconds,
    score: trueScore,
    allLive,
  };
};

const expandOutgoingEdges = (
  current: SearchState,
  options: TopKSearchOptions,
  penalties: Map<string, number>,
  bestAtNode: Map<string, number>,
  queue: SearchState[]
): void => {
  const outgoing = options.graph.adjacency.get(current.nodeId);
  if (!outgoing) {
    return;
  }
  const optimistic = options.optimistic ?? true;

  for (const edge of outgoing) {
    if (current.visited.has(edge.to)) {
      continue;
    }
    const isAssetConversion = edge.assetIn !== edge.assetOut;
    if (isAssetConversion && current.departedAssets.has(edge.assetOut)) {
      continue;
    }
    const liveQuote = options.lookupLiveQuote
      ? options.lookupLiveQuote(edge, current.amount)
      : null;
    const quote =
      liveQuote ??
      evaluateEdgeEstimate(edge, current.amount, options.prices, optimistic);

    if (!quote) {
      continue;
    }
    const nextAmount = toDecimal(quote.amountOut);
    if (!isPositive(nextAmount)) {
      continue;
    }

    const nextSeconds = current.seconds + quote.estimatedSeconds;
    const nextPenalty =
      current.penaltyFactor * getEdgePenaltyMultiplier(edge, penalties);
    const nextScore = computePathScore(
      nextAmount,
      edge.assetOut,
      nextSeconds,
      options.rankBy,
      options.prices,
      nextPenalty
    );
    if (nextScore <= 0) {
      continue;
    }

    const nodeKey = `${edge.to}:${current.hops + 1}`;
    const prevBest = bestAtNode.get(nodeKey);
    if (
      edge.to !== options.to &&
      prevBest !== undefined &&
      nextScore < prevBest * 0.985
    ) {
      continue;
    }
    if (prevBest === undefined || nextScore > prevBest) {
      bestAtNode.set(nodeKey, nextScore);
    }

    const nextDepartedAssets = isAssetConversion
      ? new Set([...current.departedAssets, edge.assetIn])
      : current.departedAssets;

    queue.push({
      nodeId: edge.to,
      amount: nextAmount,
      hops: current.hops + 1,
      seconds: nextSeconds,
      penaltyFactor: nextPenalty,
      score: nextScore,
      edges: [...current.edges, edge],
      quotes: [...current.quotes, quote],
      visited: new Set([...current.visited, edge.to]),
      departedAssets: nextDepartedAssets,
    });
  }
};

const runSingleDijkstra = (
  options: TopKSearchOptions,
  penalties: Map<string, number>,
  excludedSignatures: Set<string>
): { best: CandidatePath | null; evaluatedStates: number } => {
  const startNode = options.graph.nodes.get(options.from);
  if (!startNode) {
    return { best: null, evaluatedStates: 0 };
  }

  const initialScore = computePathScore(
    options.amountIn,
    startNode.asset,
    0,
    options.rankBy,
    options.prices,
    1
  );

  const queue: SearchState[] = [
    {
      nodeId: options.from,
      amount: options.amountIn,
      hops: 0,
      seconds: 0,
      penaltyFactor: 1,
      score: initialScore,
      edges: [],
      quotes: [],
      visited: new Set([options.from]),
      departedAssets: new Set<string>(),
    },
  ];

  const bestAtNode = new Map<string, number>();
  let bestTarget: CandidatePath | null = null;
  let evaluatedStates = 0;

  while (queue.length > 0 && evaluatedStates < MAX_SEARCH_STATES) {
    const current = popBestState(queue);
    if (!current) {
      break;
    }
    evaluatedStates += 1;

    if (bestTarget && current.score < bestTarget.score * 0.9999) {
      continue;
    }

    if (current.nodeId === options.to && current.edges.length > 0) {
      bestTarget = evaluateTargetCandidate(
        current,
        options.amountIn,
        startNode.asset,
        options.rankBy,
        options.prices,
        excludedSignatures,
        bestTarget
      );
      continue;
    }

    if (current.hops < options.maxHops) {
      expandOutgoingEdges(current, options, penalties, bestAtNode, queue);
    }
  }

  return { best: bestTarget, evaluatedStates };
};

export interface TopKResult {
  candidates: CandidatePath[];
  evaluatedStates: number;
}

export const findTopKRoutes = (options: TopKSearchOptions): TopKResult => {
  const {
    maxRoutes,
    rankBy,
    prices,
    diversityPenalty = PENALTY_DEFAULT,
  } = options;
  const penalties = new Map<string, number>();
  const excludedSignatures = new Set<string>();
  const candidates: CandidatePath[] = [];
  let totalEvaluated = 0;

  for (let i = 0; i < maxRoutes; i += 1) {
    const { best, evaluatedStates } = runSingleDijkstra(
      options,
      penalties,
      excludedSignatures
    );
    totalEvaluated += evaluatedStates;
    if (!best) {
      break;
    }

    excludedSignatures.add(pathSignature(best.edges));
    const targetAsset = best.edges.at(-1)?.assetOut ?? "";
    const unpenalizedScore = computePathScore(
      best.amountOut,
      targetAsset,
      best.totalEstimatedSeconds,
      rankBy,
      prices,
      1
    );

    candidates.push({ ...best, score: unpenalizedScore });

    for (const key of getPrimaryPenaltyKeys(best.edges)) {
      penalties.set(key, (penalties.get(key) ?? 1) * diversityPenalty);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return { candidates, evaluatedStates: totalEvaluated };
};

export const reevaluatePath = (
  edges: GraphEdge[],
  amountIn: Decimal,
  prices: PriceMap,
  lookupLiveQuote?: LiveQuoteLookup,
  optimistic = false
): CandidatePath | null => {
  let currentAmount = amountIn;
  let totalSeconds = 0;
  const quotes: EdgeQuote[] = [];
  let allLive = true;

  for (const edge of edges) {
    const live = lookupLiveQuote ? lookupLiveQuote(edge, currentAmount) : null;
    const quote =
      live ?? evaluateEdgeEstimate(edge, currentAmount, prices, optimistic);
    if (!quote) {
      return null;
    }
    const nextAmount = toDecimal(quote.amountOut);
    if (!isPositive(nextAmount)) {
      return null;
    }
    if (edge.isDynamic && quote.source !== "live") {
      allLive = false;
    }
    quotes.push(quote);
    currentAmount = nextAmount;
    totalSeconds += quote.estimatedSeconds;
  }

  const lastEdge = edges.at(-1);
  if (!lastEdge) {
    return null;
  }

  return {
    edges,
    quotes,
    amountIn,
    amountOut: currentAmount,
    totalEstimatedSeconds: totalSeconds,
    score: computePathScore(
      currentAmount,
      lastEdge.assetOut,
      totalSeconds,
      "cheapest",
      prices,
      1
    ),
    allLive,
  };
};
