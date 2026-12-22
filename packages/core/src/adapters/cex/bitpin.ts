import { z } from "zod";

import { CACHE_TTL } from "../../cache";
import {
  FALLBACK_NETWORK_FEES,
  FALLBACK_TICKERS,
} from "../../data/cex-fallback";
import { formatDecimal, toDecimal } from "../../math/decimal";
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
import { normalizeChainName, normalizeIranCurrency } from "./types";
import type { CexAdapter } from "./types";

const bitpinMarketSchema = z.object({
  code: z.string(),
  currency1: z.object({ code: z.string() }),
  currency2: z.object({ code: z.string() }),
  price: z.union([z.string(), z.number()]).optional(),
  price_info: z
    .object({
      price: z.union([z.string(), z.number()]).optional(),
      min: z.union([z.string(), z.number()]).optional(),
      max: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  order_book_info: z
    .object({
      price: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  tradable: z.boolean().optional(),
});

const bitpinMarketsResponseSchema = z.union([
  z.object({ results: z.array(bitpinMarketSchema) }),
  z.array(bitpinMarketSchema),
]);

const bitpinOrderbookResponseSchema = z.object({
  asks: z.array(
    z.tuple([
      z.union([z.string(), z.number()]),
      z.union([z.string(), z.number()]),
    ])
  ),
  bids: z.array(
    z.tuple([
      z.union([z.string(), z.number()]),
      z.union([z.string(), z.number()]),
    ])
  ),
});

const bitpinNetworkSchema = z.object({
  code: z.string().optional(),
  name: z.string().optional(),
  network: z.string().optional(),
  withdraw_fee: z.union([z.string(), z.number()]).optional(),
  min_withdraw: z.union([z.string(), z.number()]).optional(),
  min_deposit: z.union([z.string(), z.number()]).optional(),
  deposit_enable: z.boolean().optional(),
  withdraw_enable: z.boolean().optional(),
  can_deposit: z.boolean().optional(),
  can_withdraw: z.boolean().optional(),
});

const bitpinCurrencySchema = z.object({
  code: z.string(),
  tradable: z.boolean().optional(),
  networks: z.array(bitpinNetworkSchema).optional(),
  withdraw_commission: z.union([z.string(), z.number()]).optional(),
  min_withdraw: z.union([z.string(), z.number()]).optional(),
});

const bitpinCurrenciesResponseSchema = z.union([
  z.object({ results: z.array(bitpinCurrencySchema) }),
  z.array(bitpinCurrencySchema),
]);

const bitpinCurrencyNetworkSettingSchema = z.object({
  network: z.object({
    code: z.string(),
    can_deposit: z.boolean().optional(),
    can_withdraw: z.boolean().optional(),
    deposit_under_maintenance: z.boolean().optional(),
    withdraw_under_maintenance: z.boolean().optional(),
  }),
  withdraw_commission: z.union([z.string(), z.number()]).optional(),
  withdraw_commission_type: z.string().optional(),
  min_withdraw: z.union([z.string(), z.number()]).optional(),
  deposit_under_maintenance: z.boolean().optional(),
  withdraw_under_maintenance: z.boolean().optional(),
});

const bitpinCurrencyDetailResponseSchema = z.object({
  code: z.string(),
  currency_network_settings: z
    .array(bitpinCurrencyNetworkSettingSchema)
    .optional(),
});

const BITPIN_CURRENCY_DETAIL_ASSETS = [
  ...new Set(FALLBACK_NETWORK_FEES.bitpin.map((entry) => entry.asset)),
];

const formatCleanFee = (raw: string | number | undefined): string => {
  if (raw === undefined || raw === "") {
    return "0";
  }
  try {
    return formatDecimal(toDecimal(raw), 8);
  } catch {
    return "0";
  }
};

/**
 * Parses `GET https://api.bitpin.ir/v4/mkt/currency-detail/<SYMBOL>/` (CORS-open).
 * Unlike `v1/mkt/currencies/`, this endpoint includes exact per-network withdrawal
 * fees, minimums, and live deposit/withdraw maintenance flags.
 */
export const parseBitpinCurrencyDetail = (
  raw: unknown
): NetworkFeeSchedule[] => {
  const parsed = bitpinCurrencyDetailResponseSchema.parse(raw);
  const asset = normalizeIranCurrency(parsed.code);
  const settings = parsed.currency_network_settings ?? [];
  const schedules: NetworkFeeSchedule[] = [];

  for (const setting of settings) {
    if (
      setting.withdraw_commission_type !== undefined &&
      setting.withdraw_commission_type !== "value"
    ) {
      continue;
    }

    const chain = normalizeChainName(setting.network.code);
    if (!chain) {
      continue;
    }

    const staticEntry = FALLBACK_NETWORK_FEES.bitpin.find(
      (item) => item.asset === asset && item.chain === chain
    );

    const depositActive =
      (setting.network.can_deposit ?? true) &&
      !setting.network.deposit_under_maintenance &&
      !setting.deposit_under_maintenance;
    const withdrawActive =
      (setting.network.can_withdraw ?? true) &&
      !setting.network.withdraw_under_maintenance &&
      !setting.withdraw_under_maintenance;

    schedules.push({
      asset,
      chain,
      withdrawFee: formatCleanFee(setting.withdraw_commission),
      minWithdraw: formatCleanFee(setting.min_withdraw),
      minDeposit: staticEntry?.minDeposit ?? "0",
      depositActive,
      withdrawActive,
      estimatedWithdrawSeconds: chain === "ethereum" ? 300 : 120,
      estimatedDepositSeconds: chain === "ethereum" ? 300 : 120,
      source: "live",
    });
  }

  return schedules;
};

const loadBitpinNetworks = async (
  runtime: AdapterRuntime
): Promise<NetworkFeeSchedule[]> => {
  const results = await Promise.allSettled(
    BITPIN_CURRENCY_DETAIL_ASSETS.map(async (asset) => {
      const json = await fetchJsonWithTimeout(
        `https://api.bitpin.ir/v4/mkt/currency-detail/${encodeURIComponent(asset)}/`,
        runtime
      );
      return { asset, schedules: parseBitpinCurrencyDetail(json) };
    })
  );

  const combined: NetworkFeeSchedule[] = [];
  let liveAssets = 0;

  for (const [index, result] of results.entries()) {
    const asset = BITPIN_CURRENCY_DETAIL_ASSETS[index];
    if (result.status === "fulfilled" && result.value.schedules.length > 0) {
      liveAssets += 1;
      combined.push(...result.value.schedules);
      continue;
    }
    if (asset) {
      combined.push(
        ...FALLBACK_NETWORK_FEES.bitpin.filter((item) => item.asset === asset)
      );
    }
  }

  if (liveAssets === 0) {
    throw new Error("Bitpin currency detail endpoints returned no live data");
  }

  return combined;
};

export const parseBitpinMarkets = (raw: unknown): MarketTicker[] => {
  const parsed = bitpinMarketsResponseSchema.parse(raw);
  const list = Array.isArray(parsed) ? parsed : parsed.results;
  const tickers: MarketTicker[] = [];

  for (const item of list) {
    if (item.tradable === false) {
      continue;
    }
    const rawPrice =
      item.price ?? item.price_info?.price ?? item.order_book_info?.price;
    if (rawPrice === undefined || Number(rawPrice) <= 0) {
      continue;
    }
    const priceStr = String(rawPrice);
    const base = normalizeIranCurrency(item.currency1.code);
    const quote = normalizeIranCurrency(item.currency2.code);

    tickers.push({
      pair: item.code,
      base: base === "BTC" ? "WBTC" : base,
      quote,
      bid: priceStr,
      ask: priceStr,
      last: priceStr,
      source: "live",
    });
  }

  return tickers;
};

export const parseBitpinOrderbook = (
  raw: unknown,
  pair: string,
  base: string,
  quote: string
): OrderbookSnapshot => {
  const parsed = bitpinOrderbookResponseSchema.parse(raw);
  return {
    pair,
    base,
    quote,
    asks: parsed.asks.map(([price, quantity]) => ({
      price: String(price),
      quantity: String(quantity),
    })),
    bids: parsed.bids.map(([price, quantity]) => ({
      price: String(price),
      quantity: String(quantity),
    })),
    timestamp: Date.now(),
    source: "live",
  };
};

const resolveBitpinWithdrawFee = (
  rawNetFee: string | number | undefined,
  staticEntry: NetworkFeeSchedule | undefined,
  fallbackCommission: string | number | undefined
): { withdrawFee: string; source: NetworkFeeSchedule["source"] } => {
  if (rawNetFee !== undefined && Number(rawNetFee) > 0) {
    return { withdrawFee: String(rawNetFee), source: "live" };
  }
  if (staticEntry) {
    const { withdrawFee } = staticEntry;
    return { withdrawFee, source: "fallback" };
  }
  if (fallbackCommission !== undefined && Number(fallbackCommission) > 0) {
    return { withdrawFee: String(fallbackCommission), source: "live" };
  }
  return { withdrawFee: "0", source: "live" };
};

const resolvePositiveValue = (
  ...candidates: (string | number | undefined)[]
): string => {
  for (const val of candidates) {
    if (val !== undefined && Number(val) > 0) {
      return String(val);
    }
  }
  return "0";
};

const parseBitpinNetwork = (
  asset: string,
  net: z.infer<typeof bitpinNetworkSchema>,
  fallbackCommission: string | number | undefined,
  fallbackMin: string | number | undefined
): NetworkFeeSchedule | null => {
  const chainName = net.code ?? net.network ?? net.name ?? "";
  const chain = normalizeChainName(chainName);
  if (!chain) {
    return null;
  }

  const staticEntry = FALLBACK_NETWORK_FEES.bitpin.find(
    (item) => item.asset === asset && item.chain === chain
  );
  const { withdrawFee, source } = resolveBitpinWithdrawFee(
    net.withdraw_fee,
    staticEntry,
    fallbackCommission
  );
  const minWithdraw = resolvePositiveValue(
    net.min_withdraw,
    staticEntry?.minWithdraw,
    fallbackMin
  );

  return {
    asset,
    chain,
    withdrawFee,
    minWithdraw,
    minDeposit: String(net.min_deposit ?? staticEntry?.minDeposit ?? "0"),
    depositActive: net.deposit_enable ?? net.can_deposit ?? true,
    withdrawActive: net.withdraw_enable ?? net.can_withdraw ?? true,
    estimatedWithdrawSeconds: chain === "ethereum" ? 300 : 120,
    estimatedDepositSeconds: chain === "ethereum" ? 300 : 120,
    source,
  };
};

export const parseBitpinCurrencies = (raw: unknown): NetworkFeeSchedule[] => {
  const parsed = bitpinCurrenciesResponseSchema.parse(raw);
  const list = Array.isArray(parsed) ? parsed : parsed.results;
  const schedules: NetworkFeeSchedule[] = [];

  for (const currency of list) {
    const asset = normalizeIranCurrency(currency.code);
    if (!currency.networks || currency.networks.length === 0) {
      continue;
    }

    for (const net of currency.networks) {
      const entry = parseBitpinNetwork(
        asset,
        net,
        currency.withdraw_commission,
        currency.min_withdraw
      );
      if (entry) {
        schedules.push(entry);
      }
    }
  }

  return schedules;
};

export class BitpinAdapter implements CexAdapter {
  readonly id = "bitpin" as const;
  private readonly breaker = new CircuitBreaker("bitpin", "cex");

  async fetchMarkets(runtime: AdapterRuntime): Promise<MarketTicker[]> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded(
        "bitpin",
        "Circuit breaker open",
        false
      );
      return FALLBACK_TICKERS.bitpin;
    }

    try {
      const markets = await getCachedOrFetch(
        "cex:bitpin:markets",
        CACHE_TTL.tickers,
        runtime,
        async () => {
          const json = await fetchJsonWithTimeout(
            "https://api.bitpin.ir/v1/mkt/markets/",
            runtime
          );
          return parseBitpinMarkets(json);
        }
      );
      this.breaker.recordSuccess();
      return markets.length > 0 ? markets : FALLBACK_TICKERS.bitpin;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("bitpin", reason, false);
      return FALLBACK_TICKERS.bitpin;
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
        "bitpin",
        "Circuit breaker open",
        false
      );
      return null;
    }

    try {
      const book = await getCachedOrFetch(
        `cex:bitpin:orderbook:${pair}`,
        CACHE_TTL.orderbook,
        runtime,
        async () => {
          const json = await fetchJsonWithTimeout(
            `https://api.bitpin.ir/api/v1/mth/orderbook/${encodeURIComponent(pair)}/`,
            runtime
          );
          return parseBitpinOrderbook(json, pair, base, quote);
        }
      );
      this.breaker.recordSuccess();
      return book;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("bitpin", reason, false);
      return null;
    }
  }

  async fetchNetworks(runtime: AdapterRuntime): Promise<NetworkFeeSchedule[]> {
    if (this.breaker.isOpen()) {
      runtime.telemetry?.recordDegraded(
        "bitpin",
        "Circuit breaker open",
        false
      );
      return FALLBACK_NETWORK_FEES.bitpin;
    }

    try {
      const schedules = await getCachedOrFetch(
        "cex:bitpin:networks",
        CACHE_TTL.withdrawalFees,
        runtime,
        () => loadBitpinNetworks(runtime)
      );
      this.breaker.recordSuccess();
      return schedules.length > 0 ? schedules : FALLBACK_NETWORK_FEES.bitpin;
    } catch (error) {
      const reason = this.breaker.recordFailure(error);
      runtime.telemetry?.recordDegraded("bitpin", reason, false);
      return FALLBACK_NETWORK_FEES.bitpin;
    }
  }

  getHealth() {
    return this.breaker.status();
  }
}
