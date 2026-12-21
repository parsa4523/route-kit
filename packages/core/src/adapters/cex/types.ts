import type {
  AdapterHealthStatus,
  ChainId,
  ExchangeId,
  MarketTicker,
  NetworkFeeSchedule,
  OrderbookSnapshot,
} from "../../types";
import type { AdapterRuntime } from "../circuit-breaker";

export interface CexAdapter {
  readonly id: ExchangeId;
  fetchMarkets: (runtime: AdapterRuntime) => Promise<MarketTicker[]>;
  fetchOrderbook: (
    pair: string,
    base: string,
    quote: string,
    runtime: AdapterRuntime
  ) => Promise<OrderbookSnapshot | null>;
  fetchNetworks: (runtime: AdapterRuntime) => Promise<NetworkFeeSchedule[]>;
  getHealth: () => AdapterHealthStatus;
}

const NETWORK_ALIASES: Record<string, ChainId> = {
  ERC20: "ethereum",
  ETH: "ethereum",
  ETHEREUM: "ethereum",
  ARBITRUM: "arbitrum",
  ARB: "arbitrum",
  ARBITRUMONE: "arbitrum",
  "ARBITRUM ONE": "arbitrum",
  ARBITRUM_ONE: "arbitrum",
  BASE: "base",
  BASEMAINNET: "base",
  OPTIMISM: "optimism",
  OP: "optimism",
  OPMAINNET: "optimism",
  TRC20: "tron",
  TRON: "tron",
  TRX: "tron",
  TON: "ton",
  TONCOIN: "ton",
  SOL: "solana",
  SOLANA: "solana",
  SPL: "solana",
};

export const normalizeChainName = (raw: string): ChainId | null => {
  const cleaned = raw.trim().toUpperCase().replaceAll("-", "");
  if (NETWORK_ALIASES[cleaned]) {
    return NETWORK_ALIASES[cleaned];
  }
  const compact = cleaned.replaceAll(/[^A-Z0-9]/gu, "");
  return NETWORK_ALIASES[compact] ?? null;
};

export const normalizeIranCurrency = (raw: string): string => {
  const upper = raw.trim().toUpperCase();
  if (upper === "TMN" || upper === "TOMAN" || upper === "IRR") {
    return "IRT";
  }
  return upper;
};
