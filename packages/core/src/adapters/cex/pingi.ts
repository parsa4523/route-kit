import { z } from "zod";

import { CACHE_TTL } from "../../cache";
import {
  FALLBACK_NETWORK_FEES,
  FALLBACK_TICKERS,
} from "../../data/cex-fallback";
import type { Decimal } from "../../math/decimal";
import { formatDecimal, isPositive, toDecimal } from "../../math/decimal";
import type {
  MarketTicker,
  NetworkFeeSchedule,
  OrderbookSnapshot,
} from "../../types";
import {
  CircuitBreaker,
  fetchTextWithTimeout,
  getCachedOrFetch,
} from "../circuit-breaker";
import type { AdapterRuntime } from "../circuit-breaker";
import { normalizeChainName, normalizeIranCurrency } from "./types";
import type { CexAdapter } from "./types";

const NEXT_DATA_REGEX =
  /<script\s+id="__NEXT_DATA__"[^>]*>(?<json>[\s\S]*?)<\/script>/iu;

const pingiCoinSchema = z.object({
  symbol: z.string(),
  buyPrice: z.union([z.string(), z.number()]).optional(),
  sellPrice: z.union([z.string(), z.number()]).optional(),
  priceToman: z.union([z.string(), z.number()]).optional(),
  priceRial: z.union([z.string(), z.number()]).optional(),
  priceUsdt: z.union([z.string(), z.number()]).optional(),
  usdtPrice: z.union([z.string(), z.number()]).optional(),
});

const pingiFeeNetworkSchema = z.object({
  network: z.string().optional(),
  code: z.string().optional(),
  name: z.string().optional(),
  networkFee: z.union([z.string(), z.number()]).optional(),
  minimumWithdraw: z.union([z.string(), z.number()]).optional(),
  minimumDeposit: z.union([z.string(), z.number()]).optional(),
  depositActive: z.boolean().optional(),
  withdrawActive: z.boolean().optional(),
});

const pingiFeeCoinSchema = z.object({
  symbol: z.string(),
  networks: z.array(pingiFeeNetworkSchema).optional(),
});

const extractEmbeddedJson = (htmlOrJson: string): unknown => {
  const trimmed = htmlOrJson.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed) as unknown;
  }
  const match = NEXT_DATA_REGEX.exec(htmlOrJson);
  if (match?.groups?.json) {
    return JSON.parse(match.groups.json) as unknown;
  }
  throw new Error("Could not locate SSR JSON payload in Pingi HTML");
};

const findArrayByKey = (
  node: unknown,
  candidateKeys: string[],
  depth = 0
): unknown[] | null => {
  if (depth > 6 || !node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    return node;
  }
  const record = node as Record<string, unknown>;
  for (const key of candidateKeys) {
    if (Array.isArray(record[key])) {
      return record[key] as unknown[];
    }
  }
  for (const val of Object.values(record)) {
    if (val && typeof val === "object") {
      const found = findArrayByKey(val, candidateKeys, depth + 1);
      if (found) {
        return found;
      }
    }
  }
  return null;
};

/**
 * Normalizes Rial values (10x Toman) down to IRT when Rial is detected.
 * Uses USDT reference heuristic (> 400,000 for 1 USDT implies Rial rather than Toman).
 */
const normalizePingiToman = (
  rawToman: string | number | undefined,
  rawRial: string | number | undefined,
  symbol: string
): Decimal | null => {
  if (rawToman !== undefined && Number(rawToman) > 0) {
    const dec = toDecimal(rawToman);
    if (symbol === "USDT" && dec.gt(400_000)) {
      return dec.div(10);
    }
    return dec;
  }
  if (rawRial !== undefined && Number(rawRial) > 0) {
    return toDecimal(rawRial).div(10);
  }
  return null;
};

export const parsePingiCoinsSsr = (htmlOrJson: string): MarketTicker[] => {
  const payload = extractEmbeddedJson(htmlOrJson);
  const rawList = findArrayByKey(payload, [
    "coins",
    "markets",
    "currencies",
    "data",
  ]);
  if (!rawList) {
    return [];
  }

  const tickers: MarketTicker[] = [];
  for (const item of rawList) {
    const parsed = pingiCoinSchema.safeParse(item);
    if (!parsed.success) {
      continue;
    }
    const coin = parsed.data;
    const base = normalizeIranCurrency(coin.symbol);
    const baseNorm = base === "BTC" ? "WBTC" : base;

    const tomanBase = normalizePingiToman(
      coin.priceToman ?? coin.buyPrice,
      coin.priceRial,
      baseNorm
    );
    if (tomanBase && isPositive(tomanBase)) {
      const ask = coin.buyPrice
        ? (normalizePingiToman(coin.buyPrice, undefined, baseNorm) ?? tomanBase)
        : tomanBase.mul("1.002");
      const bid = coin.sellPrice
        ? (normalizePingiToman(coin.sellPrice, undefined, baseNorm) ??
          tomanBase)
        : tomanBase.mul("0.998");

      tickers.push({
        pair: `${baseNorm}_IRT`,
        base: baseNorm,
        quote: "IRT",
        bid: formatDecimal(bid, 2),
        ask: formatDecimal(ask, 2),
        last: formatDecimal(tomanBase, 2),
        source: "live",
      });
    }

    const usdtVal = coin.priceUsdt ?? coin.usdtPrice;
    if (usdtVal !== undefined && Number(usdtVal) > 0 && baseNorm !== "USDT") {
      const mid = toDecimal(usdtVal);
      tickers.push({
        pair: `${baseNorm}_USDT`,
        base: baseNorm,
        quote: "USDT",
        bid: formatDecimal(mid.mul("0.9985"), 8),
        ask: formatDecimal(mid.mul("1.0015"), 8),
        last: formatDecimal(mid, 8),
        source: "live",
      });
    }
  }

  return tickers;
};

export const parsePingiFeesSsr = (htmlOrJson: string): NetworkFeeSchedule[] => {
  const payload = extractEmbeddedJson(htmlOrJson);
  const rawList = findArrayByKey(payload, [
    "fees",
    "coins",
    "currencies",
    "data",
  ]);
  if (!rawList) {
    return [];
  }

  const schedules: NetworkFeeSchedule[] = [];
  for (const item of rawList) {
    const parsed = pingiFeeCoinSchema.safeParse(item);
    if (!parsed.success || !parsed.data.networks) {
      continue;
    }
    const asset = normalizeIranCurrency(parsed.data.symbol);
    for (const net of parsed.data.networks) {
      const chainName = net.network ?? net.code ?? net.name ?? "";
      const chain = normalizeChainName(chainName);
      if (!chain) {
        continue;
      }
      schedules.push({
        asset,
        chain,
        withdrawFee: String(net.networkFee ?? "0"),
        minWithdraw: String(net.minimumWithdraw ?? "0"),
        minDeposit: String(net.minimumDeposit ?? "0"),
        depositActive: net.depositActive ?? true,
        withdrawActive: net.withdrawActive ?? true,
        estimatedWithdrawSeconds: chain === "ethereum" ? 300 : 150,
        estimatedDepositSeconds: chain === "ethereum" ? 300 : 150,
        source: "live",
      });
    }
  }

  return schedules;
};

export class PingiAdapter implements CexAdapter {
  readonly id = "pingi" as const;
  private readonly breaker = new CircuitBreaker("pingi", "cex");

  async fetchMarkets(runtime: AdapterRuntime): Promise<MarketTicker[]> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded("pingi", "Circuit breaker open", true);
      return FALLBACK_TICKERS.pingi;
    }

    try {
      const markets = await getCachedOrFetch(
        "cex:pingi:markets",
        CACHE_TTL.tickers,
        runtime,
        async () => {
          const html = await fetchTextWithTimeout(
            "https://pingi.co/coins",
            runtime
          );
          return parsePingiCoinsSsr(html);
        }
      );
      if (markets.length === 0) {
        runtime.telemetry?.recordDegraded(
          "pingi",
          "Empty SSR market payload",
          true
        );
        return FALLBACK_TICKERS.pingi;
      }
      this.breaker.recordSuccess();
      return markets;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("pingi", reason, true);
      return FALLBACK_TICKERS.pingi;
    }
  }

  async fetchOrderbook(
    pair: string,
    base: string,
    quote: string,
    runtime: AdapterRuntime
  ): Promise<OrderbookSnapshot | null> {
    // Pingi operates as an OTC / spread venue without a public L2 orderbook endpoint;
    // synthesize a 2-tier spread book from the live SSR ticker so orderbook math works uniformly.
    const markets = await this.fetchMarkets(runtime);
    const match = markets.find(
      (m) => m.pair === pair || (m.base === base && m.quote === quote)
    );
    if (!match) {
      return null;
    }
    const ask = toDecimal(match.ask);
    const bid = toDecimal(match.bid);
    return {
      pair: match.pair,
      base: match.base,
      quote: match.quote,
      asks: [
        { price: formatDecimal(ask, 8), quantity: "50000" },
        { price: formatDecimal(ask.mul("1.003"), 8), quantity: "250000" },
      ],
      bids: [
        { price: formatDecimal(bid, 8), quantity: "50000" },
        { price: formatDecimal(bid.mul("0.997"), 8), quantity: "250000" },
      ],
      timestamp: Date.now(),
      source: match.source,
    };
  }

  async fetchNetworks(runtime: AdapterRuntime): Promise<NetworkFeeSchedule[]> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded("pingi", "Circuit breaker open", true);
      return FALLBACK_NETWORK_FEES.pingi;
    }

    try {
      const schedules = await getCachedOrFetch(
        "cex:pingi:networks",
        CACHE_TTL.withdrawalFees,
        runtime,
        async () => {
          const html = await fetchTextWithTimeout(
            "https://pingi.co/fee",
            runtime
          );
          return parsePingiFeesSsr(html);
        }
      );
      if (schedules.length === 0) {
        runtime.telemetry?.recordDegraded(
          "pingi",
          "Empty SSR fee payload",
          true
        );
        return FALLBACK_NETWORK_FEES.pingi;
      }
      this.breaker.recordSuccess();
      return schedules;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("pingi", reason, true);
      return FALLBACK_NETWORK_FEES.pingi;
    }
  }

  getHealth() {
    return this.breaker.status();
  }
}
