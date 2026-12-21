import { describe, expect, it } from "bun:test";

import {
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  parseUnits,
} from "viem";

import {
  ERC20_META_ABI,
  EvmClientRegistry,
  MULTICALL3_ABI,
  MemoryCacheStore,
  OP_GAS_ORACLE_ABI,
  QUOTER_V2_ABI,
  TelemetryTracker,
  UNISWAP_V2_PAIR_ABI,
  batchQuoteEvmChain,
  createPriceMap,
  makeEdgeQuoteCacheKey,
  resolveCustomErc20Token,
  toDecimal,
} from "../src/index";
import type { GraphEdge } from "../src/index";

describe("Multicall3 EVM batching & decoding", () => {
  it("batches UniV3 fee tiers + Aerodrome getReserves + OP Stack getL1Fee in 1 Multicall3 call", async () => {
    let ethCallCount = 0;
    let gasPriceCount = 0;

    const registry = new EvmClientRegistry(() =>
      custom({
        request: ({ method, params }) => {
          if (method === "eth_gasPrice") {
            gasPriceCount += 1;
            // 0.5 gwei
            return Promise.resolve("0x1dcd6500");
          }
          if (method === "eth_call") {
            ethCallCount += 1;
            const [callObj] = params as { data: `0x${string}` }[];
            if (!callObj) {
              throw new Error("Missing call params");
            }
            const decoded = decodeFunctionData({
              abi: MULTICALL3_ABI,
              data: callObj.data,
            });
            const [subCalls] = decoded.args;

            // Expect: 4 UniV3 fee tiers + 1 Aerodrome getReserves + 1 OP GasPriceOracle.getL1Fee = 6 subcalls
            expect(subCalls.length).toBe(6);

            const results = subCalls.map((sub, idx) => {
              // Subcalls 0..3: QuoterV2 fee tiers 100, 500, 3000, 10000
              if (idx === 0) {
                return { success: false, returnData: "0x" as const };
              }
              if (idx === 1) {
                // 500 bps tier wins with 0.3125 ETH
                return {
                  success: true,
                  returnData: encodeFunctionResult({
                    abi: QUOTER_V2_ABI,
                    functionName: "quoteExactInputSingle",
                    result: [parseUnits("0.3125", 18), 0n, 1, 120_000n],
                  }),
                };
              }
              if (idx === 2) {
                return {
                  success: true,
                  returnData: encodeFunctionResult({
                    abi: QUOTER_V2_ABI,
                    functionName: "quoteExactInputSingle",
                    result: [parseUnits("0.3100", 18), 0n, 1, 125_000n],
                  }),
                };
              }
              if (idx === 3) {
                return { success: false, returnData: "0x" as const };
              }
              // Subcall 4: Aerodrome WETH/USDC getReserves()
              if (idx === 4) {
                return {
                  success: true,
                  returnData: encodeFunctionResult({
                    abi: UNISWAP_V2_PAIR_ABI,
                    functionName: "getReserves",
                    result: [
                      parseUnits("1000", 18),
                      parseUnits("3200000", 6),
                      1_700_000_000,
                    ],
                  }),
                };
              }
              // Subcall 5: OP Stack GasPriceOracle.getL1Fee()
              return {
                success: true,
                returnData: encodeFunctionResult({
                  abi: OP_GAS_ORACLE_ABI,
                  functionName: "getL1Fee",
                  result: parseUnits("0.000003", 18),
                }),
              };
            });

            return Promise.resolve(
              encodeFunctionResult({
                abi: MULTICALL3_ABI,
                functionName: "aggregate3",
                result: results,
              })
            );
          }
          throw new Error(`Unexpected RPC method: ${method}`);
        },
      })
    );

    const telemetry = new TelemetryTracker();
    const cache = new MemoryCacheStore();
    const prices = createPriceMap();

    const uniV3Edge: GraphEdge = {
      id: "dex_swap:base:uniswap-v3:USDC:ETH",
      kind: "dex_swap",
      from: "wallet:base:USDC",
      to: "wallet:base:ETH",
      venue: "Uniswap v3 (base)",
      protocol: "uniswap-v3",
      label: "Swap USDC -> ETH on Uniswap v3 (base)",
      assetIn: "USDC",
      assetOut: "ETH",
      isDynamic: true,
      estimatedSeconds: 4,
      chainId: "base",
      dexProtocol: "uniswap-v3",
      referenceRate: "0.0003125",
      fixedFee: "0",
      feeBps: 5,
      source: "estimated",
      warnings: [],
    };

    const aeroEdge: GraphEdge = {
      ...uniV3Edge,
      id: "dex_swap:base:aerodrome:USDC:ETH",
      venue: "Aerodrome (base)",
      protocol: "aerodrome",
      dexProtocol: "aerodrome",
      feeBps: 30,
    };

    const amountIn = toDecimal("1000");
    const k1 = makeEdgeQuoteCacheKey(uniV3Edge.id, amountIn);
    const k2 = makeEdgeQuoteCacheKey(aeroEdge.id, amountIn);

    const quotes = await batchQuoteEvmChain({
      chain: "base",
      items: [
        { cacheKey: k1, edge: uniV3Edge, amountIn },
        { cacheKey: k2, edge: aeroEdge, amountIn },
      ],
      registry,
      runtime: {
        cache,
        fetchFn: globalThis.fetch,
        telemetry,
        timeoutMs: 3000,
      },
      prices,
      includeApprovalGas: true,
      customTokens: new Map(),
    });

    expect(ethCallCount).toBe(1);
    expect(gasPriceCount).toBe(1);
    expect(telemetry.snapshot().multicallBatches).toBe(1);

    const qV3 = quotes.get(k1);
    const qAero = quotes.get(k2);
    expect(qV3).not.toBeNull();
    expect(qAero).not.toBeNull();
    expect(qV3?.source).toBe("live");
    expect(qAero?.source).toBe("live");
    expect(qV3?.fees.some((f) => f.kind === "l1_data_gas")).toBe(true);
    expect(qV3?.fees.some((f) => f.kind === "gas")).toBe(true);
    expect(Number(qV3?.amountOut)).toBeGreaterThan(0.312);
    expect(Number(qAero?.amountOut)).toBeGreaterThan(0.31);
  });

  it("resolves custom ERC-20 symbol, decimals, and USD price in 1 Multicall3 call", async () => {
    // BRETT on Base
    const customAddr: `0x${string}` =
      "0x532f27101965dd16442E59d40670FaF5eBB142E4";
    let ethCalls = 0;

    const registry = new EvmClientRegistry(() =>
      custom({
        request: ({ method, params }) => {
          if (method === "eth_call") {
            ethCalls += 1;
            const [callObj] = params as { data: `0x${string}` }[];
            if (!callObj) {
              throw new Error("Missing call params");
            }
            const decoded = decodeFunctionData({
              abi: MULTICALL3_ABI,
              data: callObj.data,
            });
            const [subCalls] = decoded.args;

            const results = subCalls.map((_, idx) => {
              if (idx === 0) {
                return {
                  success: true,
                  returnData: encodeFunctionResult({
                    abi: ERC20_META_ABI,
                    functionName: "symbol",
                    result: "BRETT",
                  }),
                };
              }
              if (idx === 1) {
                return {
                  success: true,
                  returnData: encodeFunctionResult({
                    abi: ERC20_META_ABI,
                    functionName: "decimals",
                    result: 18,
                  }),
                };
              }
              if (idx === 3) {
                // 100 USDC buys 1000 BRETT => $0.10 per BRETT
                return {
                  success: true,
                  returnData: encodeFunctionResult({
                    abi: QUOTER_V2_ABI,
                    functionName: "quoteExactInputSingle",
                    result: [parseUnits("1000", 18), 0n, 1, 100_000n],
                  }),
                };
              }
              return { success: false, returnData: "0x" as const };
            });

            return Promise.resolve(
              encodeFunctionResult({
                abi: MULTICALL3_ABI,
                functionName: "aggregate3",
                result: results,
              })
            );
          }
          throw new Error(`Unexpected RPC method: ${method}`);
        },
      })
    );

    const meta = await resolveCustomErc20Token({
      chain: "base",
      address: customAddr,
      registry,
      runtime: {
        cache: new MemoryCacheStore(),
        fetchFn: globalThis.fetch,
        timeoutMs: 3000,
      },
      prices: createPriceMap(),
    });

    expect(ethCalls).toBe(1);
    expect(meta.symbol).toBe("BRETT");
    expect(meta.decimals).toBe(18);
    expect(Number(meta.usdPrice)).toBeCloseTo(0.1, 4);
  });
});
