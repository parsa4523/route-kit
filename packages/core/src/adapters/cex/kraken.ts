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
import type { CexAdapter } from "./types";

const KRAKEN_ASSET_MAP: Record<string, string> = {
  ZUSD: "USD",
  USD: "USD",
  ZEUR: "EUR",
  EUR: "EUR",
  XETH: "ETH",
  ETH: "ETH",
  XXBT: "WBTC",
  XBT: "WBTC",
  WBTC: "WBTC",
  USDT: "USDT",
  USDC: "USDC",
  ARB: "ARB",
  OP: "OP",
  LINK: "LINK",
  UNI: "UNI",
  SOL: "SOL",
  TON: "TON",
  TRX: "TRX",
};

const KRAKEN_TARGET_PAIRS = [
  "USDTZUSD",
  "USDCUSD",
  "XETHZUSD",
  "WBTCUSD",
  "ARBUSD",
  "OPUSD",
  "LINKUSD",
  "UNIUSD",
  "SOLUSD",
  "TONUSD",
  "TRXUSD",
  "USDTEUR",
  "USDCEUR",
  "XETHZEUR",
  "ARBEUR",
  "ETHUSDT",
  "ETHUSDC",
  "USDCUSDT",
] as const;

const PAIR_ASSETS_MAP: Record<string, [string, string]> = {
  USDTZUSD: ["USDT", "USD"],
  USDCUSD: ["USDC", "USD"],
  XETHZUSD: ["ETH", "USD"],
  WBTCUSD: ["WBTC", "USD"],
  ARBUSD: ["ARB", "USD"],
  OPUSD: ["OP", "USD"],
  LINKUSD: ["LINK", "USD"],
  UNIUSD: ["UNI", "USD"],
  SOLUSD: ["SOL", "USD"],
  TONUSD: ["TON", "USD"],
  TRXUSD: ["TRX", "USD"],
  USDTEUR: ["USDT", "EUR"],
  USDCEUR: ["USDC", "EUR"],
  XETHZEUR: ["ETH", "EUR"],
  ARBEUR: ["ARB", "EUR"],
  ETHUSDT: ["ETH", "USDT"],
  ETHUSDC: ["ETH", "USDC"],
  USDCUSDT: ["USDC", "USDT"],
};

const krakenTickerEntrySchema = z.object({
  a: z.tuple([z.string(), z.string(), z.string()]),
  b: z.tuple([z.string(), z.string(), z.string()]),
  c: z.tuple([z.string(), z.string()]),
  v: z.tuple([z.string(), z.string()]).optional(),
});

const krakenTickerResponseSchema = z.object({
  error: z.array(z.string()),
  result: z.record(z.string(), krakenTickerEntrySchema).optional(),
});

const krakenDepthLevelSchema = z.tuple([z.string(), z.string(), z.number()]);

const krakenDepthResponseSchema = z.object({
  error: z.array(z.string()),
  result: z
    .record(
      z.string(),
      z.object({
        asks: z.array(krakenDepthLevelSchema),
        bids: z.array(krakenDepthLevelSchema),
      })
    )
    .optional(),
});

const normalizeKrakenSymbol = (raw: string): string =>
  KRAKEN_ASSET_MAP[raw.toUpperCase()] ?? raw.toUpperCase();

const inferPairAssets = (pair: string): [string, string] | null => {
  if (PAIR_ASSETS_MAP[pair]) {
    return PAIR_ASSETS_MAP[pair];
  }
  const suffixes = ["ZUSD", "ZEUR", "USDT", "USDC", "USD", "EUR"];
  for (const suffix of suffixes) {
    if (pair.endsWith(suffix) && pair.length > suffix.length) {
      const rawBase = pair.slice(0, pair.length - suffix.length);
      return [normalizeKrakenSymbol(rawBase), normalizeKrakenSymbol(suffix)];
    }
  }
  return null;
};

export const parseKrakenTickers = (raw: unknown): MarketTicker[] => {
  const parsed = krakenTickerResponseSchema.parse(raw);
  if (parsed.error.length > 0 || !parsed.result) {
    throw new Error(`Kraken Ticker error: ${parsed.error.join(", ")}`);
  }

  const tickers: MarketTicker[] = [];
  for (const [pair, data] of Object.entries(parsed.result)) {
    const assets = inferPairAssets(pair);
    if (!assets) {
      continue;
    }
    const [base, quote] = assets;
    tickers.push({
      pair,
      base,
      quote,
      ask: data.a[0],
      bid: data.b[0],
      last: data.c[0],
      volume24hQuote: data.v?.[1],
      source: "live",
    });
  }

  return tickers;
};

export const parseKrakenDepth = (
  raw: unknown,
  pair: string,
  base: string,
  quote: string
): OrderbookSnapshot => {
  const parsed = krakenDepthResponseSchema.parse(raw);
  if (parsed.error.length > 0 || !parsed.result) {
    throw new Error(`Kraken Depth error: ${parsed.error.join(", ")}`);
  }

  const [firstKey] = Object.keys(parsed.result);
  const book = firstKey ? parsed.result[firstKey] : undefined;
  if (!book) {
    throw new Error(`Kraken Depth missing pair payload for ${pair}`);
  }

  return {
    pair: firstKey ?? pair,
    base,
    quote,
    asks: book.asks.map(([price, quantity]) => ({ price, quantity })),
    bids: book.bids.map(([price, quantity]) => ({ price, quantity })),
    timestamp: Date.now(),
    source: "live",
  };
};

export class KrakenAdapter implements CexAdapter {
  readonly id = "kraken" as const;
  private readonly breaker = new CircuitBreaker("kraken", "cex");

  async fetchMarkets(runtime: AdapterRuntime): Promise<MarketTicker[]> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded(
        "kraken",
        "Circuit breaker open",
        false
      );
      return FALLBACK_TICKERS.kraken;
    }

    try {
      const markets = await getCachedOrFetch(
        "cex:kraken:markets",
        CACHE_TTL.tickers,
        runtime,
        async () => {
          const pairParam = KRAKEN_TARGET_PAIRS.join(",");
          const json = await fetchJsonWithTimeout(
            `https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(pairParam)}`,
            runtime
          );
          return parseKrakenTickers(json);
        }
      );
      this.breaker.recordSuccess();
      return markets.length > 0 ? markets : FALLBACK_TICKERS.kraken;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("kraken", reason, false);
      return FALLBACK_TICKERS.kraken;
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
        "kraken",
        "Circuit breaker open",
        false
      );
      return null;
    }

    try {
      const book = await getCachedOrFetch(
        `cex:kraken:depth:${pair}`,
        CACHE_TTL.orderbook,
        runtime,
        async () => {
          const json = await fetchJsonWithTimeout(
            `https://api.kraken.com/0/public/Depth?pair=${encodeURIComponent(pair)}&count=50`,
            runtime
          );
          return parseKrakenDepth(json, pair, base, quote);
        }
      );
      this.breaker.recordSuccess();
      return book;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("kraken", reason, false);
      return null;
    }
  }

  fetchNetworks(): Promise<NetworkFeeSchedule[]> {
    return Promise.resolve(FALLBACK_NETWORK_FEES[this.id]);
  }

  getHealth() {
    return this.breaker.status();
  }
}
