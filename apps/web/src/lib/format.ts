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
