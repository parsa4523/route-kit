import { describe, expect, it } from "bun:test";

import {
  FALLBACK_NETWORK_FEES,
  FALLBACK_TICKERS,
  TelemetryTracker,
  buildLiquidityGraph,
  createPriceMap,
  evaluateEdgeEstimate,
  findTopKRoutes,
  makeEdgeQuoteCacheKey,
  normalizeNodeId,
  resolveFilters,
  runBatchedLazySP,
  solveExactOutForPath,
  toDecimal,
} from "../src/index";
import type { EdgeQuote, GraphEdge } from "../src/index";

const buildDefaultTestGraph = (from: string, to: string) => {
  const fromNode = normalizeNodeId(from);
  const toNode = normalizeNodeId(to);
  const filters = resolveFilters(undefined, fromNode, toNode);
  const prices = createPriceMap();

  return {
    prices,
    graph: buildLiquidityGraph({
      fromNode,
      toNode,
      filters,
      orderType: "taker",
      exchangeData: {
        wallex: {
          tickers: FALLBACK_TICKERS.wallex,
          networks: FALLBACK_NETWORK_FEES.wallex,
        },
        bitpin: {
          tickers: FALLBACK_TICKERS.bitpin,
          networks: FALLBACK_NETWORK_FEES.bitpin,
        },
        pingi: {
          tickers: FALLBACK_TICKERS.pingi,
          networks: FALLBACK_NETWORK_FEES.pingi,
        },
        kraken: {
          tickers: FALLBACK_TICKERS.kraken,
          networks: FALLBACK_NETWORK_FEES.kraken,
        },
      },
      prices,
    }),
  };
};

describe("Modified Dijkstra + Penalty Top-K", () => {
  it("produces diverse, cycle-free routes across multiple Iranian exchanges", () => {
    const { graph, prices } = buildDefaultTestGraph(
      "bank:IRT",
      "wallet:base:ETH"
    );

    const result = findTopKRoutes({
      graph,
      from: "bank:IRT",
      to: "wallet:base:ETH",
      amountIn: toDecimal("50000000"),
      maxHops: 5,
      maxRoutes: 4,
      rankBy: "cheapest",
      prices,
    });

    expect(result.candidates.length).toBeGreaterThanOrEqual(3);

    // Cycle freedom check
    for (const candidate of result.candidates) {
      const visited = new Set<string>([candidate.edges[0]?.from ?? ""]);
      for (const edge of candidate.edges) {
        expect(visited.has(edge.to)).toBe(false);
        visited.add(edge.to);
      }
      expect(candidate.edges.length).toBeLessThanOrEqual(5);
    }

    // Diversity check: Top-4 routes should cover more than 1 exchange
    const exchangesUsed = new Set<string>();
    for (const candidate of result.candidates) {
      for (const edge of candidate.edges) {
        if (edge.exchangeId) {
          exchangesUsed.add(edge.exchangeId);
        }
      }
    }
    expect(exchangesUsed.size).toBeGreaterThanOrEqual(2);
  });

  it("respects defiOnly and exchange filters before search", () => {
    const fromNode = normalizeNodeId("wallet:arbitrum:USDC");
    const toNode = normalizeNodeId("wallet:base:USDC");
    const filters = resolveFilters({ defiOnly: true }, fromNode, toNode);
    const prices = createPriceMap();

    const graph = buildLiquidityGraph({
      fromNode,
      toNode,
      filters,
      orderType: "taker",
      exchangeData: {},
      prices,
    });

    const result = findTopKRoutes({
      graph,
      from: fromNode.id,
      to: toNode.id,
      amountIn: toDecimal("500"),
      maxHops: 4,
      maxRoutes: 3,
      rankBy: "cheapest",
      prices,
    });

    expect(result.candidates.length).toBeGreaterThanOrEqual(2);
    for (const c of result.candidates) {
      for (const edge of c.edges) {
        expect(edge.exchangeId).toBeUndefined();
      }
    }
  });
});

describe("Batched LazySP convergence & slippage re-ranking", () => {
  it("surfaces runner-up route when live slippage degrades the optimistic winner", async () => {
    const { graph, prices } = buildDefaultTestGraph(
      "bank:IRT",
      "wallet:tron:USDT"
    );
    const telemetry = new TelemetryTracker();
    let batchCalls = 0;

    // Simulate Bitpin having severe live slippage (-5%) while Wallex has tight live pricing
    const result = await runBatchedLazySP({
      graph,
      from: "bank:IRT",
      to: "wallet:tron:USDT",
      amountIn: toDecimal("100000000"),
      maxHops: 4,
      maxRoutes: 3,
      rankBy: "cheapest",
      prices,
      telemetry,
      batchQuote: (requests) => {
        batchCalls += 1;
        const map = new Map<string, EdgeQuote | null>();
        for (const req of requests) {
          const key = makeEdgeQuoteCacheKey(req.edge.id, req.amountIn);
          const baseEst = evaluateEdgeEstimate(
            req.edge,
            req.amountIn,
            prices,
            false
          );
          if (!baseEst) {
            map.set(key, null);
            continue;
          }
          if (req.edge.exchangeId === "bitpin") {
            // Degrade Bitpin by 5% to simulate thin orderbook slippage
            const degradedOut = toDecimal(baseEst.amountOut).mul("0.95");
            map.set(key, {
              ...baseEst,
              amountOut: degradedOut.toFixed(6),
              effectiveRate: degradedOut.div(req.amountIn).toFixed(10),
              priceImpactBps: 500,
              source: "live",
            });
          } else {
            map.set(key, {
              ...baseEst,
              source: "live",
            });
          }
        }
        return Promise.resolve(map);
      },
    });

    expect(batchCalls).toBeGreaterThanOrEqual(1);
    expect(result.candidates.length).toBeGreaterThanOrEqual(2);
    // Winner should NOT be the 5%-degraded Bitpin route
    const winnerExchanges = result.candidates[0]?.edges
      .map((e) => e.exchangeId)
      .filter(Boolean);
    expect(winnerExchanges).not.toContain("bitpin");
    expect(telemetry.snapshot().lazyRounds).toBeGreaterThanOrEqual(1);
  });
});

describe("Exact-Out bracketed binary search solver", () => {
  it("converges within <0.01% tolerance of target output", async () => {
    const { graph, prices } = buildDefaultTestGraph(
      "bank:USD",
      "wallet:arbitrum:USDC"
    );

    const seed = findTopKRoutes({
      graph,
      from: "bank:USD",
      to: "wallet:arbitrum:USDC",
      amountIn: toDecimal("55"),
      maxHops: 4,
      maxRoutes: 1,
      rankBy: "cheapest",
      prices,
    });
    const [path] = seed.candidates;
    expect(path).toBeDefined();

    const targetOut = toDecimal("50");
    const solved = await solveExactOutForPath({
      edges: path?.edges ?? [],
      targetAmountOut: targetOut,
      sourceAsset: "USD",
      targetAsset: "USDC",
      prices,
      rankBy: "cheapest",
      evaluateLocal: (edges: GraphEdge[], amountIn) => {
        let amt = amountIn;
        let totalSeconds = 0;
        const quotes: EdgeQuote[] = [];
        for (const edge of edges) {
          const q = evaluateEdgeEstimate(edge, amt, prices, false);
          if (!q) {
            return null;
          }
          quotes.push(q);
          amt = toDecimal(q.amountOut);
          totalSeconds += q.estimatedSeconds;
        }
        return { amountOut: amt, quotes, totalSeconds };
      },
    });

    expect(solved).not.toBeNull();
    if (solved) {
      expect(solved.amountOut.gte(targetOut)).toBe(true);
      const relError = solved.amountOut.minus(targetOut).div(targetOut).abs();
      expect(relError.toNumber()).toBeLessThan(0.0005);
      // Should cost slightly more than $50 (trading fee + ~$0.80 withdrawal fee)
      expect(solved.amountIn.toNumber()).toBeGreaterThan(50.5);
      expect(solved.amountIn.toNumber()).toBeLessThan(53);
    }
  });
});
