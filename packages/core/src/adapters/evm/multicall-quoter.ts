import {
  decodeFunctionResult,
  encodeFunctionData,
  formatEther,
  formatUnits,
  getAddress,
  parseUnits,
} from "viem";

import { CACHE_TTL } from "../../cache";
import {
  ARBITRUM_GAS_INFO_PRECOMPILE,
  ERC20_APPROVAL_GAS_UNITS,
  ESTIMATED_SWAP_GAS_UNITS,
  FALLBACK_GAS_PRICE_GWEI,
  FALLBACK_L1_DATA_FEE_ETH,
  MULTICALL3_ADDRESS,
  OP_STACK_GAS_PRICE_ORACLE,
  SAMPLE_SWAP_CALLDATA,
  STATIC_RESERVE_POOLS,
  UNISWAP_V3_FEE_TIERS,
  UNISWAP_V3_QUOTER_V2,
} from "../../data/evm-config";
import { EVM_TOKENS, WETH_ADDRESSES } from "../../data/tokens";
import { convertAssetAmount, getUsdPrice } from "../../engine/transfer";
import type { PriceMap } from "../../engine/transfer";
import type { CustomTokenMetadata } from "../../graph/builder";
import {
  getConstantProductAmountOut,
  getStablePoolAmountOut,
} from "../../math/amm";
import {
  Decimal,
  ZERO,
  computePriceImpactBps,
  formatDecimal,
  isPositive,
  toDecimal,
} from "../../math/decimal";
import type { EdgeQuote, EvmChainId, FeeItem, GraphEdge } from "../../types";
import { isErc20Address } from "../../types";
import { getCachedOrFetch } from "../circuit-breaker";
import type { AdapterRuntime } from "../circuit-breaker";
import {
  ARB_GAS_INFO_ABI,
  ERC20_META_ABI,
  MULTICALL3_ABI,
  OP_GAS_ORACLE_ABI,
  QUOTER_V2_ABI,
  UNISWAP_V2_PAIR_ABI,
} from "./abis";
import type { EvmClientRegistry } from "./clients";

interface Multicall3Call {
  target: `0x${string}`;
  allowFailure: boolean;
  callData: `0x${string}`;
}

interface Multicall3Result {
  success: boolean;
  returnData: `0x${string}`;
}

export interface EvmDexBatchItem {
  cacheKey: string;
  edge: GraphEdge;
  amountIn: Decimal;
}

export interface CachedReserveState {
  reserve0: bigint;
  reserve1: bigint;
  token0: string;
  token1: string;
  decimals0: number;
  decimals1: number;
  stable: boolean;
  feeBps: number;
}

interface ResolvedEvmToken {
  address: `0x${string}`;
  decimals: number;
  symbol: string;
}

interface UniV3Plan {
  kind: "univ3";
  item: EvmDexBatchItem;
  tokenIn: ResolvedEvmToken;
  tokenOut: ResolvedEvmToken;
  callIndices: { feeTier: number; index: number }[];
}

interface ReservePlan {
  kind: "reserve";
  item: EvmDexBatchItem;
  tokenIn: ResolvedEvmToken;
  tokenOut: ResolvedEvmToken;
  poolAddress: `0x${string}`;
  token0Symbol: string;
  stable: boolean;
  feeBps: number;
  callIndex: number;
}

type DexQuotePlan = UniV3Plan | ReservePlan;

const resolveTokenForEdge = (
  chain: EvmChainId,
  asset: string,
  customTokens: Map<string, CustomTokenMetadata>
): ResolvedEvmToken | null => {
  const curated = EVM_TOKENS[chain][asset.toUpperCase()];
  if (curated) {
    return {
      address: curated.address,
      decimals: curated.decimals,
      symbol: curated.symbol,
    };
  }
  if (isErc20Address(asset)) {
    const meta = customTokens.get(`${chain}:${asset.toLowerCase()}`);
    return {
      address: getAddress(asset),
      decimals: meta?.decimals ?? 18,
      symbol: meta?.symbol ?? asset.slice(0, 8),
    };
  }
  return null;
};

const getGasPriceWei = async (
  chain: EvmChainId,
  registry: EvmClientRegistry,
  runtime: AdapterRuntime,
  customRpcUrl?: string
): Promise<{ gasPriceWei: bigint; isLive: boolean }> => {
  const cacheKey = `evm:gasPrice:${chain}`;
  const cached = await runtime.cache.get<string>(cacheKey);
  if (cached !== null) {
    runtime.telemetry?.recordCacheHit(1);
    return { gasPriceWei: BigInt(cached), isLive: true };
  }
  runtime.telemetry?.recordCacheMiss(1);

  try {
    const client = registry.getClient(chain, customRpcUrl);
    runtime.telemetry?.recordRpcCall(1);
    const gasPrice = await client.getGasPrice();
    await runtime.cache.set(cacheKey, gasPrice.toString(), CACHE_TTL.gasOracle);
    return { gasPriceWei: gasPrice, isLive: true };
  } catch {
    const fallbackWei = BigInt(
      Math.round(FALLBACK_GAS_PRICE_GWEI[chain] * 1e9)
    );
    return { gasPriceWei: fallbackWei, isLive: false };
  }
};

const buildGasFees = (
  chain: EvmChainId,
  protocol: GraphEdge["dexProtocol"],
  gasPriceWei: bigint,
  l1DataFeeWei: bigint,
  includeApprovalGas: boolean,
  assetOut: string,
  prices: PriceMap
): { fees: FeeItem[]; totalGasInAssetOut: Decimal } => {
  const swapGasUnits =
    ESTIMATED_SWAP_GAS_UNITS[protocol ?? "uniswap-v3"] +
    (includeApprovalGas ? ERC20_APPROVAL_GAS_UNITS : 0n);
  const execGasEth = toDecimal(formatEther(swapGasUnits * gasPriceWei));
  const l1GasEth = toDecimal(formatEther(l1DataFeeWei));

  const fees: FeeItem[] = [];
  if (isPositive(execGasEth)) {
    fees.push({
      kind: "gas",
      label: includeApprovalGas
        ? `${chain} execution + approval gas`
        : `${chain} execution gas`,
      amount: formatDecimal(execGasEth, 8),
      asset: "ETH",
    });
  }
  if (isPositive(l1GasEth)) {
    fees.push({
      kind: "l1_data_gas",
      label: `${chain} L1 data fee`,
      amount: formatDecimal(l1GasEth, 8),
      asset: "ETH",
    });
  }

  const totalGasInAssetOut = convertAssetAmount(
    execGasEth.plus(l1GasEth),
    "ETH",
    assetOut,
    prices
  );
  return { fees, totalGasInAssetOut };
};

const appendItemCalls = (
  chain: EvmChainId,
  item: EvmDexBatchItem,
  customTokens: Map<string, CustomTokenMetadata>,
  calls: Multicall3Call[]
): DexQuotePlan | null => {
  const tokenIn = resolveTokenForEdge(chain, item.edge.assetIn, customTokens);
  const tokenOut = resolveTokenForEdge(chain, item.edge.assetOut, customTokens);
  if (!tokenIn || !tokenOut) {
    return null;
  }

  const amountInRaw = parseUnits(
    formatDecimal(item.amountIn, tokenIn.decimals),
    tokenIn.decimals
  );
  if (amountInRaw <= 0n) {
    return null;
  }

  if (item.edge.dexProtocol === "uniswap-v3") {
    const quoterAddress = UNISWAP_V3_QUOTER_V2[chain];
    const callIndices: { feeTier: number; index: number }[] = [];
    for (const feeTier of UNISWAP_V3_FEE_TIERS) {
      callIndices.push({ feeTier, index: calls.length });
      calls.push({
        target: quoterAddress,
        allowFailure: true,
        callData: encodeFunctionData({
          abi: QUOTER_V2_ABI,
          functionName: "quoteExactInputSingle",
          args: [
            {
              tokenIn: tokenIn.address,
              tokenOut: tokenOut.address,
              amountIn: amountInRaw,
              fee: feeTier,
              sqrtPriceLimitX96: 0n,
            },
          ],
        }),
      });
    }
    return { kind: "univ3", item, tokenIn, tokenOut, callIndices };
  }

  const pool = STATIC_RESERVE_POOLS.find(
    (p) =>
      p.chain === chain &&
      p.protocol === item.edge.dexProtocol &&
      ((p.token0 === item.edge.assetIn && p.token1 === item.edge.assetOut) ||
        (p.token1 === item.edge.assetIn && p.token0 === item.edge.assetOut))
  );
  if (!pool) {
    return null;
  }

  const callIndex = calls.length;
  calls.push({
    target: pool.address,
    allowFailure: true,
    callData: encodeFunctionData({
      abi: UNISWAP_V2_PAIR_ABI,
      functionName: "getReserves",
    }),
  });
  return {
    kind: "reserve",
    item,
    tokenIn,
    tokenOut,
    poolAddress: pool.address,
    token0Symbol: pool.token0,
    stable: pool.stable,
    feeBps: pool.feeBps,
    callIndex,
  };
};

const appendL1FeeOracleCall = (
  chain: EvmChainId,
  calls: Multicall3Call[]
): number => {
  if (chain === "base" || chain === "optimism") {
    const idx = calls.length;
    calls.push({
      target: OP_STACK_GAS_PRICE_ORACLE,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: OP_GAS_ORACLE_ABI,
        functionName: "getL1Fee",
        args: [SAMPLE_SWAP_CALLDATA],
      }),
    });
    return idx;
  }
  if (chain === "arbitrum") {
    const idx = calls.length;
    calls.push({
      target: ARBITRUM_GAS_INFO_PRECOMPILE,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: ARB_GAS_INFO_ABI,
        functionName: "getL1BaseFeeEstimate",
      }),
    });
    return idx;
  }
  return -1;
};

const decodeL1DataFee = (
  chain: EvmChainId,
  l1FeeCallIndex: number,
  returnList: readonly Multicall3Result[]
): bigint => {
  const fallback = parseUnits(FALLBACK_L1_DATA_FEE_ETH[chain], 18);
  if (l1FeeCallIndex < 0) {
    return fallback;
  }
  const l1Res = returnList[l1FeeCallIndex];
  if (!l1Res?.success || l1Res.returnData === "0x") {
    return fallback;
  }
  try {
    if (chain === "base" || chain === "optimism") {
      return decodeFunctionResult({
        abi: OP_GAS_ORACLE_ABI,
        functionName: "getL1Fee",
        data: l1Res.returnData,
      });
    }
    if (chain === "arbitrum") {
      const l1BaseFee = decodeFunctionResult({
        abi: ARB_GAS_INFO_ABI,
        functionName: "getL1BaseFeeEstimate",
        data: l1Res.returnData,
      });
      return l1BaseFee * 2880n;
    }
  } catch {
    return fallback;
  }
  return fallback;
};

const decodeBestUniV3Output = (
  plan: UniV3Plan,
  returnList: readonly Multicall3Result[]
): { amountOutRaw: bigint; winningFeeBps: number } => {
  let amountOutRaw = 0n;
  let winningFeeBps = plan.item.edge.feeBps;

  for (const { feeTier, index } of plan.callIndices) {
    const res = returnList[index];
    if (!res?.success || res.returnData === "0x") {
      continue;
    }
    try {
      const [outRaw] = decodeFunctionResult({
        abi: QUOTER_V2_ABI,
        functionName: "quoteExactInputSingle",
        data: res.returnData,
      });
      if (outRaw > amountOutRaw) {
        amountOutRaw = outRaw;
        winningFeeBps = Math.round(feeTier / 100);
      }
    } catch {
      // Reverted fee tier
    }
  }
  return { amountOutRaw, winningFeeBps };
};

const decodeReservePoolOutput = (
  plan: ReservePlan,
  returnList: readonly Multicall3Result[],
  reserveCache?: Map<string, CachedReserveState>
): { amountOutRaw: bigint; winningFeeBps: number } => {
  const res = returnList[plan.callIndex];
  if (!res?.success || res.returnData === "0x") {
    return { amountOutRaw: 0n, winningFeeBps: plan.feeBps };
  }
  try {
    const [reserve0, reserve1] = decodeFunctionResult({
      abi: UNISWAP_V2_PAIR_ABI,
      functionName: "getReserves",
      data: res.returnData,
    });
    const zeroForOne = plan.item.edge.assetIn === plan.token0Symbol;
    const reserveIn = zeroForOne ? reserve0 : reserve1;
    const reserveOut = zeroForOne ? reserve1 : reserve0;
    const amountInRaw = parseUnits(
      formatDecimal(plan.item.amountIn, plan.tokenIn.decimals),
      plan.tokenIn.decimals
    );

    if (reserveCache) {
      reserveCache.set(plan.item.edge.id, {
        reserve0,
        reserve1,
        token0: plan.token0Symbol,
        token1: zeroForOne ? plan.item.edge.assetOut : plan.item.edge.assetIn,
        decimals0: zeroForOne ? plan.tokenIn.decimals : plan.tokenOut.decimals,
        decimals1: zeroForOne ? plan.tokenOut.decimals : plan.tokenIn.decimals,
        stable: plan.stable,
        feeBps: plan.feeBps,
      });
    }

    const amountOutRaw = plan.stable
      ? getStablePoolAmountOut(
          amountInRaw,
          reserveIn,
          reserveOut,
          plan.tokenIn.decimals,
          plan.tokenOut.decimals,
          BigInt(plan.feeBps)
        )
      : getConstantProductAmountOut(
          amountInRaw,
          reserveIn,
          reserveOut,
          BigInt(plan.feeBps)
        );
    return { amountOutRaw, winningFeeBps: plan.feeBps };
  } catch {
    return { amountOutRaw: 0n, winningFeeBps: plan.feeBps };
  }
};

const finalizePlanQuote = (params: {
  chain: EvmChainId;
  plan: DexQuotePlan;
  amountOutRaw: bigint;
  winningFeeBps: number;
  gasPriceWei: bigint;
  l1DataFeeWei: bigint;
  includeApprovalGas: boolean;
  prices: PriceMap;
}): EdgeQuote | null => {
  const {
    chain,
    plan,
    amountOutRaw,
    winningFeeBps,
    gasPriceWei,
    l1DataFeeWei,
    includeApprovalGas,
    prices,
  } = params;

  if (amountOutRaw <= 0n) {
    return null;
  }

  const grossOut = toDecimal(formatUnits(amountOutRaw, plan.tokenOut.decimals));
  const { fees: gasFees, totalGasInAssetOut } = buildGasFees(
    chain,
    plan.item.edge.dexProtocol,
    gasPriceWei,
    l1DataFeeWei,
    includeApprovalGas,
    plan.item.edge.assetOut,
    prices
  );

  const netOut = grossOut.minus(totalGasInAssetOut);
  if (!isPositive(netOut)) {
    return null;
  }

  const poolFeeAmount = plan.item.amountIn.mul(winningFeeBps).div(10_000);
  const fees: FeeItem[] = [
    {
      kind: "dex_pool",
      label: `${plan.item.edge.venue} pool fee`,
      amount: formatDecimal(poolFeeAmount, 8),
      asset: plan.item.edge.assetIn,
      rateBps: winningFeeBps,
    },
    ...gasFees,
  ];

  const refPriceIn = getUsdPrice(plan.item.edge.assetIn, prices);
  const refPriceOut = getUsdPrice(plan.item.edge.assetOut, prices);
  const refRate = isPositive(refPriceOut) ? refPriceIn.div(refPriceOut) : ZERO;
  const priceImpactBps = computePriceImpactBps(
    refRate,
    grossOut.div(plan.item.amountIn)
  );

  return {
    edgeId: plan.item.edge.id,
    amountIn: formatDecimal(plan.item.amountIn, 12),
    amountOut: formatDecimal(netOut, 12),
    effectiveRate: formatDecimal(netOut.div(plan.item.amountIn), 12),
    fees,
    priceImpactBps,
    estimatedSeconds: plan.item.edge.estimatedSeconds,
    source: "live",
    warnings: [],
    meta: {
      grossAmountOut: formatDecimal(grossOut, 12),
      feeTierBps: winningFeeBps,
      gasPriceGwei: formatUnits(gasPriceWei, 9),
      l1DataFeeEth: formatEther(l1DataFeeWei),
    },
  };
};

export const batchQuoteEvmChain = async (params: {
  chain: EvmChainId;
  items: EvmDexBatchItem[];
  registry: EvmClientRegistry;
  runtime: AdapterRuntime;
  prices: PriceMap;
  includeApprovalGas: boolean;
  customTokens: Map<string, CustomTokenMetadata>;
  customRpcUrl?: string;
  reserveCache?: Map<string, CachedReserveState>;
}): Promise<Map<string, EdgeQuote | null>> => {
  const {
    chain,
    items,
    registry,
    runtime,
    prices,
    includeApprovalGas,
    customTokens,
    customRpcUrl,
    reserveCache,
  } = params;

  const results = new Map<string, EdgeQuote | null>();
  if (items.length === 0) {
    return results;
  }

  const breaker = registry.getBreaker(chain);
  if (breaker.isOpen()) {
    runtime.telemetry?.recordDegraded(
      `evm:${chain}`,
      "Circuit breaker open",
      true
    );
    return results;
  }

  const cacheChecks = await Promise.all(
    items.map(async (item) => {
      const persistKey = `evm:dex:${chain}:${item.cacheKey}:${includeApprovalGas ? "1" : "0"}`;
      const cached = await runtime.cache.get<EdgeQuote>(persistKey);
      return { item, persistKey, cached };
    })
  );

  const uncachedItems: EvmDexBatchItem[] = [];
  for (const { item, cached } of cacheChecks) {
    if (cached === null) {
      runtime.telemetry?.recordCacheMiss(1);
      uncachedItems.push(item);
    } else {
      runtime.telemetry?.recordCacheHit(1);
      results.set(item.cacheKey, cached);
    }
  }
  if (uncachedItems.length === 0) {
    return results;
  }

  const calls: Multicall3Call[] = [];
  const plans: DexQuotePlan[] = [];
  for (const item of uncachedItems) {
    const plan = appendItemCalls(chain, item, customTokens, calls);
    if (plan) {
      plans.push(plan);
    } else {
      results.set(item.cacheKey, null);
    }
  }

  const l1FeeCallIndex = appendL1FeeOracleCall(chain, calls);
  if (calls.length === 0) {
    return results;
  }

  try {
    const client = registry.getClient(chain, customRpcUrl);
    const [{ gasPriceWei }, multicallRaw] = await Promise.all([
      getGasPriceWei(chain, registry, runtime, customRpcUrl),
      (async () => {
        runtime.telemetry?.recordRpcCall(1);
        runtime.telemetry?.recordMulticallBatch(1);
        return await client.readContract({
          address: MULTICALL3_ADDRESS,
          abi: MULTICALL3_ABI,
          functionName: "aggregate3",
          args: [calls],
        });
      })(),
    ]);

    const returnList = multicallRaw as readonly Multicall3Result[];
    const l1DataFeeWei = decodeL1DataFee(chain, l1FeeCallIndex, returnList);
    breaker.recordSuccess();

    const cacheWrites: Promise<void>[] = [];
    for (const plan of plans) {
      const decoded =
        plan.kind === "univ3"
          ? decodeBestUniV3Output(plan, returnList)
          : decodeReservePoolOutput(plan, returnList, reserveCache);

      const quote = finalizePlanQuote({
        chain,
        plan,
        amountOutRaw: decoded.amountOutRaw,
        winningFeeBps: decoded.winningFeeBps,
        gasPriceWei,
        l1DataFeeWei,
        includeApprovalGas,
        prices,
      });

      results.set(plan.item.cacheKey, quote);
      if (quote) {
        const persistKey = `evm:dex:${chain}:${plan.item.cacheKey}:${includeApprovalGas ? "1" : "0"}`;
        cacheWrites.push(
          runtime.cache.set(persistKey, quote, CACHE_TTL.dexQuote)
        );
      }
    }
    await Promise.all(cacheWrites);
  } catch (error) {
    const reason = breaker.recordFailure(error);
    runtime.telemetry?.recordDegraded(`evm:${chain}`, reason, true);
  }

  return results;
};

const PROBE_FEE_TIERS = [500, 3000, 10_000] as const;

const decodeBestProbeOutput = (
  rawResults: readonly Multicall3Result[],
  startIndex: number,
  count: number
): bigint => {
  let best = 0n;
  for (let i = 0; i < count; i += 1) {
    const res = rawResults[startIndex + i];
    if (!res?.success || res.returnData === "0x") {
      continue;
    }
    try {
      const [outRaw] = decodeFunctionResult({
        abi: QUOTER_V2_ABI,
        functionName: "quoteExactInputSingle",
        data: res.returnData,
      });
      if (outRaw > best) {
        best = outRaw;
      }
    } catch {
      // Reverted probe tier
    }
  }
  return best;
};

const inferCustomTokenUsdPrice = (
  rawResults: readonly Multicall3Result[],
  decimals: number,
  usdcCallStart: number,
  hasUsdc: boolean,
  wethCallStart: number,
  prices: PriceMap
): string | undefined => {
  if (hasUsdc) {
    const bestUsdcOut = decodeBestProbeOutput(
      rawResults,
      usdcCallStart,
      PROBE_FEE_TIERS.length
    );
    if (bestUsdcOut > 0n) {
      const tokensFor100Usd = toDecimal(formatUnits(bestUsdcOut, decimals));
      if (isPositive(tokensFor100Usd)) {
        return formatDecimal(new Decimal(100).div(tokensFor100Usd), 10);
      }
    }
  }

  const bestWethOut = decodeBestProbeOutput(
    rawResults,
    wethCallStart,
    PROBE_FEE_TIERS.length
  );
  if (bestWethOut > 0n) {
    const tokensForEth = toDecimal(formatUnits(bestWethOut, decimals));
    const ethUsd = getUsdPrice("ETH", prices).mul("0.05");
    if (isPositive(tokensForEth)) {
      return formatDecimal(ethUsd.div(tokensForEth), 10);
    }
  }
  return undefined;
};

export const resolveCustomErc20Token = async (params: {
  chain: EvmChainId;
  address: `0x${string}`;
  registry: EvmClientRegistry;
  runtime: AdapterRuntime;
  prices: PriceMap;
  customRpcUrl?: string;
}): Promise<CustomTokenMetadata> => {
  const { chain, address, registry, runtime, prices, customRpcUrl } = params;
  const checksummed = getAddress(address);
  const cacheKey = `evm:erc20:${chain}:${checksummed.toLowerCase()}`;

  return await getCachedOrFetch(
    cacheKey,
    CACHE_TTL.tokenMeta,
    runtime,
    async () => {
      const client = registry.getClient(chain, customRpcUrl);
      const quoter = UNISWAP_V3_QUOTER_V2[chain];
      const usdc = EVM_TOKENS[chain].USDC;
      const weth = WETH_ADDRESSES[chain];

      const calls: Multicall3Call[] = [
        {
          target: checksummed,
          allowFailure: true,
          callData: encodeFunctionData({
            abi: ERC20_META_ABI,
            functionName: "symbol",
          }),
        },
        {
          target: checksummed,
          allowFailure: true,
          callData: encodeFunctionData({
            abi: ERC20_META_ABI,
            functionName: "decimals",
          }),
        },
      ];

      const usdcCallStart = calls.length;
      if (usdc) {
        const usdcProbeAmount = parseUnits("100", usdc.decimals);
        for (const fee of PROBE_FEE_TIERS) {
          calls.push({
            target: quoter,
            allowFailure: true,
            callData: encodeFunctionData({
              abi: QUOTER_V2_ABI,
              functionName: "quoteExactInputSingle",
              args: [
                {
                  tokenIn: usdc.address,
                  tokenOut: checksummed,
                  amountIn: usdcProbeAmount,
                  fee,
                  sqrtPriceLimitX96: 0n,
                },
              ],
            }),
          });
        }
      }

      const wethCallStart = calls.length;
      const wethProbeAmount = parseUnits("0.05", 18);
      for (const fee of PROBE_FEE_TIERS) {
        calls.push({
          target: quoter,
          allowFailure: true,
          callData: encodeFunctionData({
            abi: QUOTER_V2_ABI,
            functionName: "quoteExactInputSingle",
            args: [
              {
                tokenIn: weth,
                tokenOut: checksummed,
                amountIn: wethProbeAmount,
                fee,
                sqrtPriceLimitX96: 0n,
              },
            ],
          }),
        });
      }

      let symbol = `${checksummed.slice(0, 6)}...${checksummed.slice(-4)}`;
      let decimals = 18;
      let usdPrice: string | undefined;

      try {
        runtime.telemetry?.recordRpcCall(1);
        runtime.telemetry?.recordMulticallBatch(1);
        const rawResults = (await client.readContract({
          address: MULTICALL3_ADDRESS,
          abi: MULTICALL3_ABI,
          functionName: "aggregate3",
          args: [calls],
        })) as readonly Multicall3Result[];

        const [symRes, decRes] = rawResults;
        if (symRes?.success && symRes.returnData !== "0x") {
          symbol = decodeFunctionResult({
            abi: ERC20_META_ABI,
            functionName: "symbol",
            data: symRes.returnData,
          });
        }
        if (decRes?.success && decRes.returnData !== "0x") {
          decimals = Number(
            decodeFunctionResult({
              abi: ERC20_META_ABI,
              functionName: "decimals",
              data: decRes.returnData,
            })
          );
        }

        usdPrice = inferCustomTokenUsdPrice(
          rawResults,
          decimals,
          usdcCallStart,
          Boolean(usdc),
          wethCallStart,
          prices
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        runtime.telemetry?.recordDegraded(`evm:${chain}`, reason, true);
      }

      return { chain, address: checksummed, symbol, decimals, usdPrice };
    }
  );
};
