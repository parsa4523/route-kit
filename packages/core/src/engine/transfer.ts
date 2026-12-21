import { FALLBACK_USD_PRICES } from "../data/tokens";
import type { Decimal } from "../math/decimal";
import {
  BPS_DENOMINATOR,
  ONE,
  ZERO,
  formatDecimal,
  isPositive,
  toDecimal,
} from "../math/decimal";
import type { EdgeQuote, FeeItem, GraphEdge } from "../types";

/** Spread slack epsilon (~25 bps) for optimistic Stage 2 lower bounds */
export const OPTIMISTIC_SLACK_BPS = 25;

export type PriceMap = Record<string, Decimal>;

export const createPriceMap = (
  overrides?: Record<string, string>
): PriceMap => {
  const map: PriceMap = {};
  for (const [asset, price] of Object.entries(FALLBACK_USD_PRICES)) {
    map[asset.toUpperCase()] = toDecimal(price);
  }
  if (overrides) {
    for (const [asset, price] of Object.entries(overrides)) {
      const dec = toDecimal(price);
      if (isPositive(dec)) {
        map[asset.toUpperCase()] = dec;
      }
    }
  }
  return map;
};

export const getUsdPrice = (asset: string, prices: PriceMap): Decimal =>
  prices[asset.toUpperCase()] ?? ONE;

export const toUsdValue = (
  amount: Decimal,
  asset: string,
  prices: PriceMap
): Decimal => amount.mul(getUsdPrice(asset, prices));

export const convertAssetAmount = (
  amount: Decimal,
  fromAsset: string,
  toAsset: string,
  prices: PriceMap
): Decimal => {
  if (fromAsset.toUpperCase() === toAsset.toUpperCase()) {
    return amount;
  }
  const fromUsd = getUsdPrice(fromAsset, prices);
  const toUsd = getUsdPrice(toAsset, prices);
  if (!isPositive(toUsd)) {
    return ZERO;
  }
  return amount.mul(fromUsd).div(toUsd);
};

/**
 * Size-aware slippage heuristic in bps for unquoted dynamic edges.
 */
export const estimateSlippageBps = (
  amountIn: Decimal,
  edge: GraphEdge,
  prices: PriceMap
): number => {
  if (!edge.isDynamic) {
    return 0;
  }
  const depthUsd = edge.estimatedDepthUsd ?? 250_000;
  if (depthUsd <= 0) {
    return 50;
  }
  const tradeUsd = toUsdValue(amountIn, edge.assetIn, prices).toNumber();
  const ratio = tradeUsd / depthUsd;
  // Mild linear impact heuristic capped at 500 bps
  return Math.min(500, Math.max(0, Math.round(ratio * 100)));
};

const computeCappedFee = (
  amountIn: Decimal,
  edge: GraphEdge
): { feeIn: Decimal; rateBps: number } => {
  const fixed = toDecimal(edge.fixedFee);
  let proportional = amountIn.mul(edge.feeBps).div(BPS_DENOMINATOR);

  if (edge.minFeeFloor) {
    const floor = toDecimal(edge.minFeeFloor);
    if (isPositive(floor) && proportional.lt(floor)) {
      proportional = floor;
    }
  }
  if (edge.maxFeeCap) {
    const cap = toDecimal(edge.maxFeeCap);
    if (isPositive(cap) && proportional.gt(cap)) {
      proportional = cap;
    }
  }

  return {
    feeIn: fixed.plus(proportional),
    rateBps: edge.feeBps,
  };
};

const buildStaticFeeKind = (edge: GraphEdge): FeeItem["kind"] => {
  if (edge.kind === "fiat_deposit" || edge.kind === "fiat_withdraw") {
    return "fiat_rail";
  }
  if (edge.kind === "cex_withdraw" || edge.kind === "cex_deposit") {
    return "withdrawal";
  }
  if (edge.kind === "cex_trade") {
    return "trading";
  }
  if (edge.kind === "dex_swap") {
    return "dex_pool";
  }
  return "bridge";
};

/**
 * Evaluates a graph edge without making external RPC/HTTP calls.
 * - For static edges (fiat rails, CEX withdrawal/deposit), returns the exact structural transfer.
 * - For dynamic edges (CEX trade, DEX swap, bridge):
 *   - When `optimistic = true` (Stage 2 Dijkstra), applies the optimistic lower bound:
 *     c_hat(x) = FixedFee + x * max(0, FeeRate + SlippageHat(x) - epsilon)
 *   - When `optimistic = false`, applies full reference rate + fee + slippage estimate.
 */
export const evaluateEdgeEstimate = (
  edge: GraphEdge,
  amountIn: Decimal,
  prices: PriceMap,
  optimistic: boolean
): EdgeQuote | null => {
  if (!isPositive(amountIn)) {
    return null;
  }

  if (edge.minAmount) {
    const minReq = toDecimal(edge.minAmount);
    if (amountIn.lt(minReq)) {
      return null;
    }
  }

  const refRate = toDecimal(edge.referenceRate);
  if (!isPositive(refRate)) {
    return null;
  }

  if (!edge.isDynamic) {
    const { feeIn } = computeCappedFee(amountIn, edge);
    let amountOut: Decimal;
    const fees: FeeItem[] = [];

    if (edge.fixedFeeInOutAsset) {
      const grossOut = amountIn.mul(refRate);
      amountOut = grossOut.minus(feeIn);
      if (isPositive(feeIn)) {
        fees.push({
          kind: buildStaticFeeKind(edge),
          label: `${edge.label} fee`,
          amount: formatDecimal(feeIn, 8),
          asset: edge.assetOut,
          rateBps: edge.feeBps > 0 ? edge.feeBps : undefined,
        });
      }
    } else {
      const netIn = amountIn.minus(feeIn);
      amountOut = netIn.mul(refRate);
      if (isPositive(feeIn)) {
        fees.push({
          kind: buildStaticFeeKind(edge),
          label: `${edge.label} fee`,
          amount: formatDecimal(feeIn, 8),
          asset: edge.assetIn,
          rateBps: edge.feeBps > 0 ? edge.feeBps : undefined,
        });
      }
    }

    if (!isPositive(amountOut)) {
      return null;
    }

    return {
      edgeId: edge.id,
      amountIn: formatDecimal(amountIn, 12),
      amountOut: formatDecimal(amountOut, 12),
      effectiveRate: formatDecimal(amountOut.div(amountIn), 12),
      fees,
      priceImpactBps: 0,
      estimatedSeconds: edge.estimatedSeconds,
      source: edge.source,
      warnings: [...edge.warnings],
      meta: edge.meta,
    };
  }

  // Dynamic edge heuristic (Stage 2 optimistic bound or fallback estimate)
  const fixedFee = toDecimal(edge.fixedFee);
  const estSlippageBps = estimateSlippageBps(amountIn, edge, prices);
  const rawTotalBps = edge.feeBps + estSlippageBps;
  const effectiveBps = optimistic
    ? Math.max(0, rawTotalBps - OPTIMISTIC_SLACK_BPS)
    : rawTotalBps;

  const feeMultiplier = ONE.minus(toDecimal(effectiveBps).div(BPS_DENOMINATOR));
  const netIn = amountIn.minus(fixedFee).mul(feeMultiplier);
  const amountOut = netIn.mul(refRate);

  if (!isPositive(amountOut)) {
    return null;
  }

  const feeAmount = amountIn
    .mul(toDecimal(edge.feeBps).div(BPS_DENOMINATOR))
    .plus(fixedFee);
  const fees: FeeItem[] = [];
  if (isPositive(feeAmount)) {
    fees.push({
      kind: buildStaticFeeKind(edge),
      label: `${edge.label} (est.)`,
      amount: formatDecimal(feeAmount, 8),
      asset: edge.assetIn,
      rateBps: edge.feeBps > 0 ? edge.feeBps : undefined,
    });
  }

  return {
    edgeId: edge.id,
    amountIn: formatDecimal(amountIn, 12),
    amountOut: formatDecimal(amountOut, 12),
    effectiveRate: formatDecimal(amountOut.div(amountIn), 12),
    fees,
    priceImpactBps: optimistic ? 0 : estSlippageBps,
    estimatedSeconds: edge.estimatedSeconds,
    source: "estimated",
    warnings: [...edge.warnings],
    meta: edge.meta,
  };
};
