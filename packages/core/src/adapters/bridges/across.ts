import { formatUnits, parseUnits } from "viem";
import { z } from "zod";

import { CACHE_TTL } from "../../cache";
import {
  FALLBACK_GAS_PRICE_GWEI,
  FALLBACK_L1_DATA_FEE_ETH,
} from "../../data/evm-config";
import { EVM_CHAIN_NUMERIC_IDS, EVM_TOKENS } from "../../data/tokens";
import { convertAssetAmount } from "../../engine/transfer";
import type { PriceMap } from "../../engine/transfer";
import {
  Decimal,
  formatDecimal,
  isPositive,
  toDecimal,
} from "../../math/decimal";
import type {
  AdapterHealthStatus,
  EdgeQuote,
  EvmChainId,
  GraphEdge,
} from "../../types";
import {
  CircuitBreaker,
  fetchJsonWithTimeout,
  getCachedOrFetch,
} from "../circuit-breaker";
import type { AdapterRuntime } from "../circuit-breaker";

const acrossSuggestedFeesSchema = z.object({
  totalRelayFee: z
    .object({
      pct: z.string().optional(),
      total: z.string(),
    })
    .optional(),
  relayFeeTotal: z.string().optional(),
  estimatedFillTimeSec: z.union([z.number(), z.string()]).optional(),
  isAmountTooLow: z.boolean().optional(),
  limits: z
    .object({
      minDeposit: z.string().optional(),
      maxDeposit: z.string().optional(),
    })
    .optional(),
});

export interface ParsedAcrossQuote {
  relayFeeRaw: bigint;
  estimatedFillTimeSec: number;
  isAmountTooLow: boolean;
}

export const parseAcrossSuggestedFees = (raw: unknown): ParsedAcrossQuote => {
  const parsed = acrossSuggestedFeesSchema.parse(raw);
  const feeTotal = parsed.totalRelayFee?.total ?? parsed.relayFeeTotal ?? "0";
  const fillSec = parsed.estimatedFillTimeSec
    ? Number(parsed.estimatedFillTimeSec)
    : 20;

  return {
    relayFeeRaw: BigInt(feeTotal),
    estimatedFillTimeSec:
      Number.isFinite(fillSec) && fillSec > 0 ? fillSec : 20,
    isAmountTooLow: Boolean(parsed.isAmountTooLow),
  };
};

const buildFallbackAcrossQuote = (
  edge: GraphEdge,
  fromChain: EvmChainId,
  toChain: EvmChainId,
  amountIn: Decimal
): EdgeQuote | null => {
  const isL1 = fromChain === "ethereum" || toChain === "ethereum";
  const feeBps = isL1 ? 15 : 8;
  const feeDec = amountIn.mul(feeBps).div(10_000);
  const amountOut = amountIn.minus(feeDec);
  if (!isPositive(amountOut)) {
    return null;
  }

  return {
    edgeId: edge.id,
    amountIn: formatDecimal(amountIn, 12),
    amountOut: formatDecimal(amountOut, 12),
    effectiveRate: formatDecimal(amountOut.div(amountIn), 12),
    fees: [
      {
        kind: "bridge",
        label: "Across relayer fee (fallback est.)",
        amount: formatDecimal(feeDec, 8),
        asset: edge.assetIn,
        rateBps: feeBps,
      },
    ],
    priceImpactBps: 0,
    estimatedSeconds: isL1 ? 60 : 20,
    source: "fallback",
    warnings: ["Across API unavailable; using fallback relayer estimate."],
  };
};

const buildCctpQuote = (
  edge: GraphEdge,
  fromChain: EvmChainId,
  toChain: EvmChainId,
  amountIn: Decimal,
  prices: PriceMap
): EdgeQuote | null => {
  const originGasEth = new Decimal(FALLBACK_GAS_PRICE_GWEI[fromChain])
    .mul(130_000)
    .div(1e9)
    .plus(toDecimal(FALLBACK_L1_DATA_FEE_ETH[fromChain]));
  const destGasEth = new Decimal(FALLBACK_GAS_PRICE_GWEI[toChain])
    .mul(140_000)
    .div(1e9)
    .plus(toDecimal(FALLBACK_L1_DATA_FEE_ETH[toChain]));
  const totalGasEth = originGasEth.plus(destGasEth);
  const gasInUsdc = convertAssetAmount(
    totalGasEth,
    "ETH",
    edge.assetIn,
    prices
  );

  const amountOut = amountIn.minus(gasInUsdc);
  if (!isPositive(amountOut)) {
    return null;
  }

  return {
    edgeId: edge.id,
    amountIn: formatDecimal(amountIn, 12),
    amountOut: formatDecimal(amountOut, 12),
    effectiveRate: formatDecimal(amountOut.div(amountIn), 12),
    fees: [
      {
        kind: "gas",
        label: `CCTP burn (${fromChain}) + mint (${toChain}) gas`,
        amount: formatDecimal(totalGasEth, 8),
        asset: "ETH",
      },
    ],
    priceImpactBps: 0,
    estimatedSeconds: fromChain === "ethereum" ? 1080 : 900,
    source: "estimated",
    warnings: ["Circle CCTP requires ~13-18 min attestation finality."],
  };
};

export class BridgeAdapter {
  private readonly acrossBreaker = new CircuitBreaker(
    "bridge:across",
    "bridge"
  );

  async quoteBridge(
    edge: GraphEdge,
    amountIn: Decimal,
    prices: PriceMap,
    runtime: AdapterRuntime
  ): Promise<EdgeQuote | null> {
    if (!edge.chainId || !edge.toChainId) {
      return null;
    }
    const fromChain = edge.chainId as EvmChainId;
    const toChain = edge.toChainId as EvmChainId;

    if (edge.bridgeId === "cctp") {
      return buildCctpQuote(edge, fromChain, toChain, amountIn, prices);
    }

    return await this.quoteAcross(
      edge,
      fromChain,
      toChain,
      amountIn,
      prices,
      runtime
    );
  }

  private async quoteAcross(
    edge: GraphEdge,
    fromChain: EvmChainId,
    toChain: EvmChainId,
    amountIn: Decimal,
    prices: PriceMap,
    runtime: AdapterRuntime
  ): Promise<EdgeQuote | null> {
    const token = EVM_TOKENS[fromChain][edge.assetIn];
    if (!token) {
      return null;
    }

    const amountRaw = parseUnits(
      formatDecimal(amountIn, token.decimals),
      token.decimals
    );
    if (amountRaw <= 0n) {
      return null;
    }

    if (this.acrossBreaker.isOpen()) {
      runtime.telemetry?.recordDegraded(
        "bridge:across",
        "Circuit breaker open",
        true
      );
      return buildFallbackAcrossQuote(edge, fromChain, toChain, amountIn);
    }

    const originChainId = EVM_CHAIN_NUMERIC_IDS[fromChain];
    const destinationChainId = EVM_CHAIN_NUMERIC_IDS[toChain];
    const cacheKey = `bridge:across:${originChainId}:${destinationChainId}:${token.address}:${amountIn.toPrecision(4)}`;

    try {
      const parsed = await getCachedOrFetch(
        cacheKey,
        CACHE_TTL.bridgeQuote,
        runtime,
        async () => {
          const url = new URL("https://app.across.to/api/suggested-fees");
          url.searchParams.set("token", token.address);
          url.searchParams.set("originChainId", String(originChainId));
          url.searchParams.set(
            "destinationChainId",
            String(destinationChainId)
          );
          url.searchParams.set("amount", amountRaw.toString());

          const json = await fetchJsonWithTimeout(url.toString(), runtime);
          return parseAcrossSuggestedFees(json);
        }
      );

      this.acrossBreaker.recordSuccess();

      if (parsed.isAmountTooLow || parsed.relayFeeRaw >= amountRaw) {
        return null;
      }

      const feeDec = toDecimal(formatUnits(parsed.relayFeeRaw, token.decimals));
      const gasCostEth = new Decimal(FALLBACK_GAS_PRICE_GWEI[fromChain])
        .mul(120_000)
        .div(1e9)
        .plus(toDecimal(FALLBACK_L1_DATA_FEE_ETH[fromChain]));
      const gasInAsset = convertAssetAmount(
        gasCostEth,
        "ETH",
        edge.assetIn,
        prices
      );

      const amountOut = amountIn.minus(feeDec).minus(gasInAsset);
      if (!isPositive(amountOut)) {
        return null;
      }

      const rateBps = Math.round(feeDec.div(amountIn).mul(10_000).toNumber());

      return {
        edgeId: edge.id,
        amountIn: formatDecimal(amountIn, 12),
        amountOut: formatDecimal(amountOut, 12),
        effectiveRate: formatDecimal(amountOut.div(amountIn), 12),
        fees: [
          {
            kind: "bridge",
            label: "Across relayer fee",
            amount: formatDecimal(feeDec, 8),
            asset: edge.assetIn,
            rateBps,
          },
          {
            kind: "gas",
            label: `${fromChain} deposit gas`,
            amount: formatDecimal(gasCostEth, 8),
            asset: "ETH",
          },
        ],
        priceImpactBps: 0,
        estimatedSeconds: parsed.estimatedFillTimeSec,
        source: "live",
        warnings: [],
      };
    } catch (error) {
      const reason = this.acrossBreaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("bridge:across", reason, true);
      return buildFallbackAcrossQuote(edge, fromChain, toChain, amountIn);
    }
  }

  getHealth(): AdapterHealthStatus {
    return this.acrossBreaker.status();
  }
}
