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
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  getCachedOrFetch,
} from "../circuit-breaker";
import type { AdapterRuntime } from "../circuit-breaker";
import { normalizeChainName, normalizeIranCurrency } from "./types";
import type { CexAdapter } from "./types";

const NEXT_DATA_REGEX =
  /<script\s+id="__NEXT_DATA__"[^>]*>(?<json>[\s\S]*?)<\/script>/iu;

/** Pingi's own web app calls this host from the browser, so it sends `Access-Control-Allow-Origin: *`. */
const PINGI_API_BASE = "https://api5.pingi.co";
const PINGI_PRICES_URL = `${PINGI_API_BASE}/trading/market/prices/`;
const PINGI_CURRENCY_INFO_URL = `${PINGI_API_BASE}/crypto/currency/info/`;
const PINGI_SSR_COINS_URL = "https://pingi.co/coins";
const PINGI_SSR_FEES_URL = "https://pingi.co/fee";

const pingiPriceEntrySchema = z.object({
  market: z.string(),
  currentPrice: z.union([z.string(), z.number()]),
  marketVolume: z.union([z.string(), z.number()]).optional(),
});

const pingiPricesResponseSchema = z.object({
  data: z.record(z.string(), z.unknown()),
});

const pingiCurrencyInfoResponseSchema = z.object({
  data: z.array(z.unknown()),
});

const pingiCoinSchema = z.object({
  symbol: z.string(),
  buyPrice: z.union([z.string(), z.number()]).optional(),
  sellPrice: z.union([z.string(), z.number()]).optional(),
  priceToman: z.union([z.string(), z.number()]).optional(),
  priceRial: z.union([z.string(), z.number()]).optional(),
  priceUsdt: z.union([z.string(), z.number()]).optional(),
  usdtPrice: z.union([z.string(), z.number()]).optional(),
});

const pingiDehydratedMarketSchema = z.object({
  currency: z.string(),
  market_to: z.string(),
  current_price: z.union([z.string(), z.number()]),
  market_volume: z.union([z.string(), z.number()]).optional(),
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

const pingiFlatFeeSchema = z.object({
  tickerSymbol: z.string(),
  blockChainTitle: z.string().optional(),
  blockChainNetwork: z.string().optional(),
  networkFee: z.union([z.string(), z.number()]).optional(),
  minimumWithdraw: z.union([z.string(), z.number()]).optional(),
  minimumDeposit: z.union([z.string(), z.number()]).optional(),
  depositActive: z.boolean().optional(),
  withdrawActive: z.boolean().optional(),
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

const extractDehydratedQueryData = (
  payload: unknown,
  targetKey: string
): unknown => {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const root = payload as {
    props?: {
      pageProps?: {
        dehydratedState?: {
          queries?: {
            queryKey?: unknown[];
            state?: { data?: unknown };
          }[];
        };
      };
    };
  };
  const queries = root.props?.pageProps?.dehydratedState?.queries;
  if (!Array.isArray(queries)) {
    return null;
  }
  const matched = queries.find(
    (q) => Array.isArray(q.queryKey) && q.queryKey[0] === targetKey
  );
  return matched?.state?.data ?? null;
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
    return node.length > 0 ? node : null;
  }
  const record = node as Record<string, unknown>;
  for (const key of candidateKeys) {
    const val = record[key];
    if (Array.isArray(val) && val.length > 0) {
      return val as unknown[];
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

const formatCleanDecimal = (raw: string | number | undefined): string => {
  if (raw === undefined || raw === "") {
    return "0";
  }
  try {
    const dec = toDecimal(raw);
    return formatDecimal(dec, 8);
  } catch {
    return "0";
  }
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

interface PingiTickerInput {
  pair: string;
  currency: string;
  quoteCurrency: string;
  price: string | number;
  volume?: string | number;
}

const buildPingiTicker = (input: PingiTickerInput): MarketTicker | null => {
  const baseRaw = normalizeIranCurrency(input.currency);
  const base = baseRaw === "BTC" ? "WBTC" : baseRaw;
  const quote = normalizeIranCurrency(input.quoteCurrency);
  const price = toDecimal(input.price);
  if (!isPositive(price)) {
    return null;
  }

  const isIrt = quote === "IRT";
  const halfSpread = isIrt ? "0.002" : "0.0015";
  const decimals = isIrt ? 2 : 8;
  const ask = price.mul(toDecimal(1).plus(halfSpread));
  const bid = price.mul(toDecimal(1).minus(halfSpread));

  return {
    pair: input.pair || `${base}_${quote}`,
    base,
    quote,
    bid: formatDecimal(bid, decimals),
    ask: formatDecimal(ask, decimals),
    last: formatDecimal(price, decimals),
    volume24hQuote:
      input.volume === undefined ? undefined : String(input.volume),
    source: "live",
  };
};

const parseDehydratedMarketsDict = (
  marketsDict: Record<string, unknown>
): MarketTicker[] => {
  const tickers: MarketTicker[] = [];
  for (const [pairKey, rawEntry] of Object.entries(marketsDict)) {
    const parsed = pingiDehydratedMarketSchema.safeParse(rawEntry);
    if (!parsed.success) {
      continue;
    }
    const entry = parsed.data;
    const ticker = buildPingiTicker({
      pair: pairKey,
      currency: entry.currency,
      quoteCurrency: entry.market_to,
      price: entry.current_price,
      volume: entry.market_volume,
    });
    if (ticker) {
      tickers.push(ticker);
    }
  }
  return tickers;
};

/** Parses `GET api5.pingi.co/trading/market/prices/` (CORS-open JSON, keys like `USDT_IRT`). */
export const parsePingiPricesApi = (raw: unknown): MarketTicker[] => {
  const parsed = pingiPricesResponseSchema.parse(raw);
  const tickers: MarketTicker[] = [];

  for (const [pairKey, rawEntry] of Object.entries(parsed.data)) {
    const entry = pingiPriceEntrySchema.safeParse(rawEntry);
    if (!entry.success) {
      continue;
    }
    const [currency, quoteCurrency] = entry.data.market.split("_");
    if (!currency || !quoteCurrency) {
      continue;
    }
    const ticker = buildPingiTicker({
      pair: pairKey,
      currency,
      quoteCurrency,
      price: entry.data.currentPrice,
      volume: entry.data.marketVolume,
    });
    if (ticker) {
      tickers.push(ticker);
    }
  }

  return tickers;
};

export const parsePingiCoinsSsr = (htmlOrJson: string): MarketTicker[] => {
  const payload = extractEmbeddedJson(htmlOrJson);

  const dehydratedMarkets = extractDehydratedQueryData(payload, "markets");
  if (
    dehydratedMarkets &&
    typeof dehydratedMarkets === "object" &&
    !Array.isArray(dehydratedMarkets)
  ) {
    const dictTickers = parseDehydratedMarketsDict(
      dehydratedMarkets as Record<string, unknown>
    );
    if (dictTickers.length > 0) {
      return dictTickers;
    }
  }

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

const parseFlatFeeList = (rawList: unknown[]): NetworkFeeSchedule[] => {
  const schedules: NetworkFeeSchedule[] = [];
  for (const item of rawList) {
    const parsed = pingiFlatFeeSchema.safeParse(item);
    if (!parsed.success) {
      continue;
    }
    const entry = parsed.data;
    const assetRaw = normalizeIranCurrency(entry.tickerSymbol);
    const asset = assetRaw === "BTC" ? "WBTC" : assetRaw;
    const chain =
      normalizeChainName(entry.blockChainNetwork ?? "") ??
      normalizeChainName(entry.blockChainTitle ?? "");
    if (!chain) {
      continue;
    }
    schedules.push({
      asset,
      chain,
      withdrawFee: formatCleanDecimal(entry.networkFee),
      minWithdraw: formatCleanDecimal(entry.minimumWithdraw),
      minDeposit: formatCleanDecimal(entry.minimumDeposit),
      depositActive: entry.depositActive ?? true,
      withdrawActive: entry.withdrawActive ?? true,
      estimatedWithdrawSeconds: chain === "ethereum" ? 300 : 150,
      estimatedDepositSeconds: chain === "ethereum" ? 300 : 150,
      source: "live",
    });
  }
  return schedules;
};

/** Parses `GET api5.pingi.co/crypto/currency/info/` (CORS-open JSON, same records as the /fee SSR table). */
export const parsePingiCurrencyInfoApi = (raw: unknown): NetworkFeeSchedule[] =>
  parseFlatFeeList(pingiCurrencyInfoResponseSchema.parse(raw).data);

export const parsePingiFeesSsr = (htmlOrJson: string): NetworkFeeSchedule[] => {
  const payload = extractEmbeddedJson(htmlOrJson);

  const dehydratedFees = extractDehydratedQueryData(payload, "fees");
  if (Array.isArray(dehydratedFees) && dehydratedFees.length > 0) {
    const flatSchedules = parseFlatFeeList(dehydratedFees);
    if (flatSchedules.length > 0) {
      return flatSchedules;
    }
  }

  const rawList = findArrayByKey(payload, [
    "fees",
    "coins",
    "currencies",
    "data",
  ]);
  if (!rawList) {
    return [];
  }

  const flatFallback = parseFlatFeeList(rawList);
  if (flatFallback.length > 0) {
    return flatFallback;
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
        withdrawFee: formatCleanDecimal(net.networkFee),
        minWithdraw: formatCleanDecimal(net.minimumWithdraw),
        minDeposit: formatCleanDecimal(net.minimumDeposit),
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

/** Prefers the CORS-open JSON API; falls back to scraping the SSR page (server/CLI only). */
const loadPingiMarkets = async (
  runtime: AdapterRuntime
): Promise<MarketTicker[]> => {
  try {
    const json = await fetchJsonWithTimeout(PINGI_PRICES_URL, runtime);
    const parsed = parsePingiPricesApi(json);
    if (parsed.length > 0) {
      return parsed;
    }
  } catch {
    // Fall through to SSR scraping
  }
  const html = await fetchTextWithTimeout(PINGI_SSR_COINS_URL, runtime);
  return parsePingiCoinsSsr(html);
};

const loadPingiNetworks = async (
  runtime: AdapterRuntime
): Promise<NetworkFeeSchedule[]> => {
  try {
    const json = await fetchJsonWithTimeout(PINGI_CURRENCY_INFO_URL, runtime);
    const parsed = parsePingiCurrencyInfoApi(json);
    if (parsed.length > 0) {
      return parsed;
    }
  } catch {
    // Fall through to SSR scraping
  }
  const html = await fetchTextWithTimeout(PINGI_SSR_FEES_URL, runtime);
  return parsePingiFeesSsr(html);
};

export class PingiAdapter implements CexAdapter {
  readonly id = "pingi" as const;
  private readonly breaker = new CircuitBreaker("pingi", "cex");

  async fetchMarkets(runtime: AdapterRuntime): Promise<MarketTicker[]> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded("pingi", "Circuit breaker open", false);
      return FALLBACK_TICKERS.pingi;
    }

    try {
      const markets = await getCachedOrFetch(
        "cex:pingi:markets",
        CACHE_TTL.tickers,
        runtime,
        async () => {
          const parsed = await loadPingiMarkets(runtime);
          if (parsed.length === 0) {
            throw new Error("Empty Pingi market payload");
          }
          return parsed;
        }
      );
      this.breaker.recordSuccess();
      return markets;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("pingi", reason, false);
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
      runtime.telemetry?.recordDegraded("pingi", "Circuit breaker open", false);
      return FALLBACK_NETWORK_FEES.pingi;
    }

    try {
      const schedules = await getCachedOrFetch(
        "cex:pingi:networks",
        CACHE_TTL.withdrawalFees,
        runtime,
        async () => {
          const parsed = await loadPingiNetworks(runtime);
          if (parsed.length === 0) {
            throw new Error("Empty Pingi fee payload");
          }
          return parsed;
        }
      );
      this.breaker.recordSuccess();
      return schedules;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("pingi", reason, false);
      return FALLBACK_NETWORK_FEES.pingi;
    }
  }

  getHealth() {
    return this.breaker.status();
  }
}
