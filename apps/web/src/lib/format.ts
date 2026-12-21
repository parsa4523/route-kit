import {
  ALL_BRIDGE_IDS,
  ALL_CHAIN_IDS,
  ALL_DEX_IDS,
  ALL_EXCHANGE_IDS,
  isErc20Address,
} from "@route-kit/core";
import type {
  BridgeId,
  ChainId,
  DexProtocolId,
  EvmChainId,
  ExchangeFeeTier,
  ExchangeId,
} from "@route-kit/core";

export interface SavedVenuePreferences {
  exchanges: ExchangeId[];
  chains: ChainId[];
  dexes: DexProtocolId[];
  bridges: BridgeId[];
  defiOnly: boolean;
  userFeeTiers: Partial<Record<ExchangeId, ExchangeFeeTier>>;
  customRpcs: Partial<Record<EvmChainId, string>>;
}

const STORAGE_KEY = "route-kit:venue-preferences:v1";

export const DEFAULT_VENUE_PREFERENCES: SavedVenuePreferences = {
  exchanges: [...ALL_EXCHANGE_IDS],
  chains: [...ALL_CHAIN_IDS],
  dexes: [...ALL_DEX_IDS],
  bridges: [...ALL_BRIDGE_IDS],
  defiOnly: false,
  userFeeTiers: {},
  customRpcs: {},
};

export const loadVenuePreferences = (): SavedVenuePreferences => {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) {
      return DEFAULT_VENUE_PREFERENCES;
    }
    const parsed = JSON.parse(raw) as Partial<SavedVenuePreferences>;
    return {
      exchanges: Array.isArray(parsed.exchanges)
        ? parsed.exchanges
        : [...ALL_EXCHANGE_IDS],
      chains: Array.isArray(parsed.chains) ? parsed.chains : [...ALL_CHAIN_IDS],
      dexes: Array.isArray(parsed.dexes) ? parsed.dexes : [...ALL_DEX_IDS],
      bridges: Array.isArray(parsed.bridges)
        ? parsed.bridges
        : [...ALL_BRIDGE_IDS],
      defiOnly: Boolean(parsed.defiOnly),
      userFeeTiers: parsed.userFeeTiers ?? {},
      customRpcs: parsed.customRpcs ?? {},
    };
  } catch {
    return DEFAULT_VENUE_PREFERENCES;
  }
};

export const saveVenuePreferences = (prefs: SavedVenuePreferences): void => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors in private browsing
  }
};

export const formatAmountWithAsset = (
  amount: string,
  asset: string
): string => {
  const num = Number(amount);
  const upper = asset.toUpperCase();
  const displayAsset = isErc20Address(asset)
    ? `${asset.slice(0, 6)}...${asset.slice(-4)}`
    : upper;

  if (!Number.isFinite(num)) {
    return `${amount} ${displayAsset}`;
  }

  if (upper === "IRT") {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(num)} IRT`;
  }
  if (upper === "USD") {
    return `$${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num)}`;
  }
  if (upper === "EUR") {
    return `€${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num)}`;
  }
  if (upper === "USDT" || upper === "USDC") {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(num)} ${displayAsset}`;
  }
  let maxFrac = 8;
  if (num >= 100) {
    maxFrac = 4;
  } else if (num >= 1) {
    maxFrac = 6;
  }
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: maxFrac }).format(num)} ${displayAsset}`;
};

export const formatDuration = (seconds: number): string => {
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const mins = Math.round(seconds / 60);
  if (mins < 60) {
    return `~${mins}m`;
  }
  const hours = (seconds / 3600).toFixed(1);
  return `~${hours}h`;
};

export const extractAssetFromNodeId = (nodeId: string): string => {
  const parts = nodeId.split(":");
  return parts.at(-1) ?? "";
};

export interface ParsedNodeParts {
  venueKind: "bank" | "cex" | "wallet";
  venueId: string;
  asset: string;
}

export const parseNodeParts = (nodeId: string): ParsedNodeParts => {
  const parts = nodeId.split(":");
  if (parts[0] === "bank" && parts[1]) {
    return { venueKind: "bank", venueId: "bank", asset: parts[1] };
  }
  if (parts[0] === "cex" && parts[1] && parts[2]) {
    return { venueKind: "cex", venueId: parts[1], asset: parts[2] };
  }
  if (parts[0] === "wallet" && parts[1] && parts[2]) {
    return { venueKind: "wallet", venueId: parts[1], asset: parts[2] };
  }
  return { venueKind: "bank", venueId: "bank", asset: "IRT" };
};

const VENUE_DISPLAY_NAMES: Record<string, string> = {
  bank: "Bank Rail",
  wallex: "Wallex CEX",
  bitpin: "Bitpin CEX",
  pingi: "Pingi CEX",
  kraken: "Kraken CEX",
  ethereum: "Ethereum Wallet",
  arbitrum: "Arbitrum Wallet",
  base: "Base Wallet",
  optimism: "Optimism Wallet",
  tron: "Tron Wallet",
  ton: "TON Wallet",
  solana: "Solana Wallet",
};

export const formatVenueSubtitle = (nodeId: string): string => {
  const parsed = parseNodeParts(nodeId);
  if (parsed.venueKind === "bank") {
    if (parsed.asset === "IRT") {
      return "Bank · Shetab Rail";
    }
    if (parsed.asset === "USD") {
      return "Bank · ACH / Wire";
    }
    if (parsed.asset === "EUR") {
      return "Bank · SEPA Instant";
    }
    return "Bank · Fiat Rail";
  }
  return VENUE_DISPLAY_NAMES[parsed.venueId] ?? parsed.venueId;
};

export const formatNumericDisplay = (amount: string, asset: string): string => {
  const num = Number(amount);
  if (!Number.isFinite(num)) {
    return amount;
  }
  const upper = asset.toUpperCase();
  if (upper === "IRT") {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(
      num
    );
  }
  if (upper === "USD" || upper === "EUR") {
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  }
  if (upper === "USDT" || upper === "USDC") {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(
      num
    );
  }
  let maxFrac = 6;
  if (num >= 100) {
    maxFrac = 3;
  } else if (num >= 1) {
    maxFrac = 4;
  }
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: maxFrac,
  }).format(num);
};

export const getQuickAmountsForAsset = (
  asset: string
): { label: string; value: string }[] => {
  const upper = asset.toUpperCase();
  if (upper === "IRT") {
    return [
      { label: "10M", value: "10000000" },
      { label: "50M", value: "50000000" },
      { label: "100M", value: "100000000" },
    ];
  }
  if (
    upper === "USD" ||
    upper === "EUR" ||
    upper === "USDT" ||
    upper === "USDC"
  ) {
    return [
      { label: "100", value: "100" },
      { label: "500", value: "500" },
      { label: "1K", value: "1000" },
    ];
  }
  if (upper === "ETH") {
    return [
      { label: "0.1", value: "0.1" },
      { label: "1", value: "1" },
      { label: "5", value: "5" },
    ];
  }
  if (upper === "WBTC") {
    return [
      { label: "0.01", value: "0.01" },
      { label: "0.1", value: "0.1" },
      { label: "0.5", value: "0.5" },
    ];
  }
  return [
    { label: "10", value: "10" },
    { label: "100", value: "100" },
    { label: "1K", value: "1000" },
  ];
};

export const formatNodeLabel = (nodeId: string): string => {
  const parts = nodeId.split(":");
  if (parts[0] === "bank" && parts[1]) {
    return `Bank (${parts[1]})`;
  }
  if (parts[0] === "cex" && parts[1] && parts[2]) {
    const venue = parts[1].charAt(0).toUpperCase() + parts[1].slice(1);
    return `${venue} · ${parts[2]}`;
  }
  if (parts[0] === "wallet" && parts[1] && parts[2]) {
    const chain = parts[1].charAt(0).toUpperCase() + parts[1].slice(1);
    const asset = isErc20Address(parts[2])
      ? `${parts[2].slice(0, 6)}...${parts[2].slice(-4)}`
      : parts[2];
    return `${chain} Wallet · ${asset}`;
  }
  return nodeId;
};
