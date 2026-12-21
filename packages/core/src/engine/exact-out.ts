import type { LiquidityGraph } from "../graph/builder";
import { Decimal, ZERO, isPositive, toDecimal } from "../math/decimal";
import type { EdgeQuote, GraphEdge, RankBy } from "../types";
import { computePathScore } from "./dijkstra";
import type { CandidatePath } from "./dijkstra";
import { makeEdgeQuoteCacheKey } from "./lazy-sp";
import type { BatchDynamicQuoter } from "./lazy-sp";
import { convertAssetAmount, evaluateEdgeEstimate } from "./transfer";
import type { PriceMap } from "./transfer";

export interface LocalPathEvalResult {
  amountOut: Decimal;
  quotes: EdgeQuote[];
  totalSeconds: number;
}

export type LocalPathEvaluator = (
  edges: GraphEdge[],
  amountIn: Decimal
) => LocalPathEvalResult | null;

export interface ExactOutSolveOptions {
  edges: GraphEdge[];
  targetAmountOut: Decimal;
  sourceAsset: string;
  targetAsset: string;
  prices: PriceMap;
  rankBy: RankBy;
  evaluateLocal: LocalPathEvaluator;
  verifyLive?: BatchDynamicQuoter;
  toleranceRatio?: number;
  maxIterations?: number;
}

export const estimateInitialInput = (
  edges: GraphEdge[],
  targetAmountOut: Decimal,
  sourceAsset: string,
  targetAsset: string,
  prices: PriceMap
): Decimal => {
  let needed = targetAmountOut;
  for (let i = edges.length - 1; i >= 0; i -= 1) {
    const edge = edges[i];
    if (!edge) {
      continue;
    }
    const rate = toDecimal(edge.referenceRate);
    const feeFactor = new Decimal(1).minus(
      new Decimal(edge.feeBps).div(10_000)
    );
    const fixed = toDecimal(edge.fixedFee);
    if (isPositive(rate) && isPositive(feeFactor)) {
      needed = edge.fixedFeeInOutAsset
        ? needed.plus(fixed).div(rate.mul(feeFactor))
        : needed.div(rate.mul(feeFactor)).plus(fixed);
    }
  }
  if (isPositive(needed)) {
    return needed;
  }
  return convertAssetAmount(targetAmountOut, targetAsset, sourceAsset, prices);
};

const bracketAndSearch = (
  edges: GraphEdge[],
  x0: Decimal,
  targetAmountOut: Decimal,
  evaluateLocal: LocalPathEvaluator,
  toleranceRatio: number,
  maxIterations: number
): { input: Decimal; evaluation: LocalPathEvalResult } | null => {
  let low = x0.mul("0.95");
  let high = x0.mul("1.08");

  for (let i = 0; i < 6; i += 1) {
    const evalLow = evaluateLocal(edges, low);
    if (!evalLow || evalLow.amountOut.lt(targetAmountOut)) {
      break;
    }
    low = low.mul("0.8");
  }

  let highEval = evaluateLocal(edges, high);
  for (let i = 0; i < 12; i += 1) {
    if (highEval && highEval.amountOut.gte(targetAmountOut)) {
      break;
    }
    high = high.mul(2);
    highEval = evaluateLocal(edges, high);
  }

  if (!highEval || highEval.amountOut.lt(targetAmountOut)) {
    return null;
  }

  let bestInput = high;
  let bestEval = highEval;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    const mid = low.plus(high).div(2);
    const evalMid = evaluateLocal(edges, mid);

    if (evalMid && evalMid.amountOut.gte(targetAmountOut)) {
      bestInput = mid;
      bestEval = evalMid;
      high = mid;

      const relErr = evalMid.amountOut
        .minus(targetAmountOut)
        .div(targetAmountOut)
        .abs();
      if (relErr.lte(toleranceRatio)) {
        break;
      }
    } else {
      low = mid;
    }

    if (
      high
        .minus(low)
        .div(high)
        .lte(toleranceRatio / 2)
    ) {
      break;
    }
  }

  return { input: bestInput, evaluation: bestEval };
};

const verifyConvergedPathLive = async (
  edges: GraphEdge[],
  bestInput: Decimal,
  bestEval: LocalPathEvalResult,
  prices: PriceMap,
  verifyLive: BatchDynamicQuoter
): Promise<LocalPathEvalResult> => {
  const dynamicRequests: { edge: GraphEdge; amountIn: Decimal }[] = [];
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    const q = bestEval.quotes[i];
    if (edge && q && edge.isDynamic) {
      dynamicRequests.push({ edge, amountIn: toDecimal(q.amountIn) });
    }
  }
  if (dynamicRequests.length === 0) {
    return bestEval;
  }

  const verified = await verifyLive(dynamicRequests);
  let runningAmount = bestInput;
  let runningSeconds = 0;
  const updatedQuotes: EdgeQuote[] = [];

  for (const edge of edges) {
    const quote = edge.isDynamic
      ? (verified.get(makeEdgeQuoteCacheKey(edge.id, runningAmount)) ??
        verified.get(edge.id) ??
        null)
      : evaluateEdgeEstimate(edge, runningAmount, prices, false);
    if (!quote) {
      return bestEval;
    }
    updatedQuotes.push(quote);
    runningAmount = toDecimal(quote.amountOut);
    runningSeconds += quote.estimatedSeconds;
  }

  if (!isPositive(runningAmount)) {
    return bestEval;
  }

  return {
    amountOut: runningAmount,
    quotes: updatedQuotes,
    totalSeconds: runningSeconds,
  };
};

export const solveExactOutForPath = async (
  options: ExactOutSolveOptions
): Promise<CandidatePath | null> => {
  // Default tolerance 0.01%
  const toleranceRatio = options.toleranceRatio ?? 0.0001;
  const maxIterations = options.maxIterations ?? 18;

  if (!isPositive(options.targetAmountOut) || options.edges.length === 0) {
    return null;
  }

  const x0 = estimateInitialInput(
    options.edges,
    options.targetAmountOut,
    options.sourceAsset,
    options.targetAsset,
    options.prices
  );
  if (!isPositive(x0)) {
    return null;
  }

  const converged = bracketAndSearch(
    options.edges,
    x0,
    options.targetAmountOut,
    options.evaluateLocal,
    toleranceRatio,
    maxIterations
  );
  if (!converged) {
    return null;
  }

  const finalEval = options.verifyLive
    ? await verifyConvergedPathLive(
        options.edges,
        converged.input,
        converged.evaluation,
        options.prices,
        options.verifyLive
      )
    : converged.evaluation;

  const allLive = options.edges.every(
    (edge, idx) => !edge.isDynamic || finalEval.quotes[idx]?.source === "live"
  );

  const inverseScore = computePathScore(
    new Decimal(1).div(converged.input),
    options.sourceAsset,
    finalEval.totalSeconds,
    options.rankBy,
    options.prices,
    1
  );

  return {
    edges: options.edges,
    quotes: finalEval.quotes,
    amountIn: converged.input,
    amountOut: finalEval.amountOut,
    totalEstimatedSeconds: finalEval.totalSeconds,
    score: inverseScore,
    allLive,
  };
};

export const estimateSeedInputForExactOut = (
  graph: LiquidityGraph,
  from: string,
  to: string,
  targetAmountOut: Decimal,
  prices: PriceMap
): Decimal => {
  const fromNode = graph.nodes.get(from);
  const toNode = graph.nodes.get(to);
  if (!fromNode || !toNode) {
    return ZERO;
  }
  const baseConverted = convertAssetAmount(
    targetAmountOut,
    toNode.asset,
    fromNode.asset,
    prices
  );
  return baseConverted.mul("1.03");
};
