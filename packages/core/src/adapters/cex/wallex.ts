import { z } from "zod";

import { CACHE_TTL } from "../../cache";
import {
  FALLBACK_NETWORK_FEES,
  FALLBACK_TICKERS,
} from "../../data/cex-fallback";
import type {
  MarketTicker,
  NetworkFeeSchedule,
  OrderbookSnapshot,
} from "../../types";
import {
  CircuitBreaker,
  fetchJsonWithTimeout,
  getCachedOrFetch,
} from "../circuit-breaker";
import type { AdapterRuntime } from "../circuit-breaker";
import { normalizeIranCurrency } from "./types";
import type { CexAdapter } from "./types";

const wallexMarketEntrySchema = z.object({
  symbol: z.string(),
  baseAsset: z.string(),
  quoteAsset: z.string(),
  isZeroFee: z.boolean().optional(),
  stats: z
    .object({
      bidPrice: z.union([z.string(), z.number()]).optional(),
      askPrice: z.union([z.string(), z.number()]).optional(),
      lastPrice: z.union([z.string(), z.number()]).optional(),
      "24h_quoteVolume": z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
});

const wallexMarketsResponseSchema = z.object({
  result: z.object({
    symbols: z.record(z.string(), wallexMarketEntrySchema),
  }),
});

const wallexDepthLevelSchema = z.object({
  price: z.union([z.string(), z.number()]),
  quantity: z.union([z.string(), z.number()]),
});

const wallexDepthResponseSchema = z.object({
  result: z.object({
    ask: z.array(wallexDepthLevelSchema),
    bid: z.array(wallexDepthLevelSchema),
  }),
});

export const parseWallexMarkets = (raw: unknown): MarketTicker[] => {
  const parsed = wallexMarketsResponseSchema.parse(raw);
  const tickers: MarketTicker[] = [];

  for (const entry of Object.values(parsed.result.symbols)) {
    const bid = String(entry.stats?.bidPrice ?? entry.stats?.lastPrice ?? "0");
    const ask = String(entry.stats?.askPrice ?? entry.stats?.lastPrice ?? "0");
    const last = String(entry.stats?.lastPrice ?? ask);
    if (Number(bid) <= 0 || Number(ask) <= 0) {
      continue;
    }

    const base = normalizeIranCurrency(entry.baseAsset);
    const quote = normalizeIranCurrency(entry.quoteAsset);

    tickers.push({
      pair: entry.symbol,
      base: base === "BTC" ? "WBTC" : base,
      quote,
      bid,
      ask,
      last,
      volume24hQuote: entry.stats?.["24h_quoteVolume"]
        ? String(entry.stats["24h_quoteVolume"])
        : undefined,
      isZeroFee: entry.isZeroFee ?? false,
      source: "live",
    });
  }

  return tickers;
};

export const parseWallexDepth = (
  raw: unknown,
  pair: string,
  base: string,
  quote: string
): OrderbookSnapshot => {
  const parsed = wallexDepthResponseSchema.parse(raw);
  return {
    pair,
    base,
    quote,
    asks: parsed.result.ask.map((lvl) => ({
      price: String(lvl.price),
      quantity: String(lvl.quantity),
    })),
    bids: parsed.result.bid.map((lvl) => ({
      price: String(lvl.price),
      quantity: String(lvl.quantity),
    })),
    timestamp: Date.now(),
    source: "live",
  };
};

export class WallexAdapter implements CexAdapter {
  readonly id = "wallex" as const;
  private readonly breaker = new CircuitBreaker("wallex", "cex");

  async fetchMarkets(runtime: AdapterRuntime): Promise<MarketTicker[]> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded(
        "wallex",
        "Circuit breaker open",
        false
      );
      return FALLBACK_TICKERS.wallex;
    }

    try {
      const markets = await getCachedOrFetch(
        "cex:wallex:markets",
        CACHE_TTL.tickers,
        runtime,
        async () => {
          const json = await fetchJsonWithTimeout(
            "https://api.wallex.ir/v1/markets",
            runtime
          );
          return parseWallexMarkets(json);
        }
      );
      this.breaker.recordSuccess();
      return markets.length > 0 ? markets : FALLBACK_TICKERS.wallex;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("wallex", reason, false);
      return FALLBACK_TICKERS.wallex;
    }
  }

  async fetchOrderbook(
    pair: string,
    base: string,
    quote: string,
    runtime: AdapterRuntime
  ): Promise<OrderbookSnapshot | null> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded(
        "wallex",
        "Circuit breaker open",
        false
      );
      return null;
    }

    try {
      const book = await getCachedOrFetch(
        `cex:wallex:depth:${pair}`,
        CACHE_TTL.orderbook,
        runtime,
        async () => {
          const json = await fetchJsonWithTimeout(
            `https://api.wallex.ir/v1/depth?symbol=${encodeURIComponent(pair)}`,
            runtime
          );
          return parseWallexDepth(json, pair, base, quote);
        }
      );
      this.breaker.recordSuccess();
      return book;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("wallex", reason, false);
      return null;
    }
  }

  fetchNetworks(): Promise<NetworkFeeSchedule[]> {
    // Wallex public withdrawal fee table is maintained via versioned static snapshot
    return Promise.resolve(FALLBACK_NETWORK_FEES[this.id]);
  }

  getHealth() {
    return this.breaker.status();
  }
}
