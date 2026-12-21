import type { AssetSymbol, ChainId, EvmChainId } from "../types";

export interface EvmTokenInfo {
  symbol: AssetSymbol;
  name: string;
  address: `0x${string}`;
  decimals: number;
  isNative?: boolean;
}

export const EVM_CHAIN_NUMERIC_IDS: Record<EvmChainId, number> = {
  ethereum: 1,
  arbitrum: 42_161,
  base: 8453,
  optimism: 10,
};

export const WETH_ADDRESSES: Record<EvmChainId, `0x${string}`> = {
  ethereum: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  arbitrum: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
  base: "0x4200000000000000000000000000000000000006",
  optimism: "0x4200000000000000000000000000000000000006",
};

export const EVM_TOKENS: Record<
  EvmChainId,
  Record<AssetSymbol, EvmTokenInfo>
> = {
  ethereum: {
    ETH: {
      symbol: "ETH",
      name: "Ether",
      address: WETH_ADDRESSES.ethereum,
      decimals: 18,
      isNative: true,
    },
    WETH: {
      symbol: "WETH",
      name: "Wrapped Ether",
      address: WETH_ADDRESSES.ethereum,
      decimals: 18,
    },
    USDC: {
      symbol: "USDC",
      name: "USD Coin",
      address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      decimals: 6,
    },
    USDT: {
      symbol: "USDT",
      name: "Tether USD",
      address: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
      decimals: 6,
    },
    WBTC: {
      symbol: "WBTC",
      name: "Wrapped Bitcoin",
      address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
      decimals: 8,
    },
    LINK: {
      symbol: "LINK",
      name: "Chainlink",
      address: "0x514910771AF9Ca656af840dff83E8264EcF986CA",
      decimals: 18,
    },
    UNI: {
      symbol: "UNI",
      name: "Uniswap",
      address: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984",
      decimals: 18,
    },
  },
  arbitrum: {
    ETH: {
      symbol: "ETH",
      name: "Ether",
      address: WETH_ADDRESSES.arbitrum,
      decimals: 18,
      isNative: true,
    },
    WETH: {
      symbol: "WETH",
      name: "Wrapped Ether",
      address: WETH_ADDRESSES.arbitrum,
      decimals: 18,
    },
    USDC: {
      symbol: "USDC",
      name: "USD Coin",
      address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      decimals: 6,
    },
    USDT: {
      symbol: "USDT",
      name: "Tether USD",
      address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
      decimals: 6,
    },
    WBTC: {
      symbol: "WBTC",
      name: "Wrapped Bitcoin",
      address: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f",
      decimals: 8,
    },
    ARB: {
      symbol: "ARB",
      name: "Arbitrum",
      address: "0x912CE59144191C1204E64559FE8253a0e49E6548",
      decimals: 18,
    },
    LINK: {
      symbol: "LINK",
      name: "Chainlink",
      address: "0xf97f4df75117a78c1A5a0DBb814Af92458539FB4",
      decimals: 18,
    },
    UNI: {
      symbol: "UNI",
      name: "Uniswap",
      address: "0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0",
      decimals: 18,
    },
  },
  base: {
    ETH: {
      symbol: "ETH",
      name: "Ether",
      address: WETH_ADDRESSES.base,
      decimals: 18,
      isNative: true,
    },
    WETH: {
      symbol: "WETH",
      name: "Wrapped Ether",
      address: WETH_ADDRESSES.base,
      decimals: 18,
    },
    USDC: {
      symbol: "USDC",
      name: "USD Coin",
      address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      decimals: 6,
    },
    USDT: {
      symbol: "USDT",
      name: "Tether USD",
      address: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2",
      decimals: 6,
    },
    WBTC: {
      symbol: "WBTC",
      name: "Coinbase Wrapped BTC",
      address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf",
      decimals: 8,
    },
  },
  optimism: {
    ETH: {
      symbol: "ETH",
      name: "Ether",
      address: WETH_ADDRESSES.optimism,
      decimals: 18,
      isNative: true,
    },
    WETH: {
      symbol: "WETH",
      name: "Wrapped Ether",
      address: WETH_ADDRESSES.optimism,
      decimals: 18,
    },
    USDC: {
      symbol: "USDC",
      name: "USD Coin",
      address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
      decimals: 6,
    },
    USDT: {
      symbol: "USDT",
      name: "Tether USD",
      address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58",
      decimals: 6,
    },
    WBTC: {
      symbol: "WBTC",
      name: "Wrapped Bitcoin",
      address: "0x68f180fcCe6836688e9084f035309E29Bf0A2095",
      decimals: 8,
    },
    OP: {
      symbol: "OP",
      name: "Optimism",
      address: "0x4200000000000000000000000000000000000042",
      decimals: 18,
    },
    LINK: {
      symbol: "LINK",
      name: "Chainlink",
      address: "0x350a791Bfc2C21F9Ed5d10980Dad2e2638ffa7f6",
      decimals: 18,
    },
  },
};

export const CHAIN_SUPPORTED_ASSETS: Record<ChainId, AssetSymbol[]> = {
  ethereum: ["ETH", "USDC", "USDT", "WBTC", "LINK", "UNI"],
  arbitrum: ["ETH", "USDC", "USDT", "WBTC", "ARB", "LINK", "UNI"],
  base: ["ETH", "USDC", "USDT", "WBTC"],
  optimism: ["ETH", "USDC", "USDT", "WBTC", "OP", "LINK"],
  tron: ["USDT", "TRX"],
  ton: ["USDT", "TON"],
  solana: ["USDC", "USDT", "SOL"],
};

export const ASSET_DECIMALS: Record<string, number> = {
  IRT: 0,
  USD: 2,
  EUR: 2,
  USDT: 6,
  USDC: 6,
  ETH: 18,
  WETH: 18,
  WBTC: 8,
  BTC: 8,
  ARB: 18,
  OP: 18,
  LINK: 18,
  UNI: 18,
  SOL: 9,
  TON: 9,
  TRX: 6,
};

/**
 * Fallback USD reference prices used when live tickers haven't been loaded yet
 * or an adapter is degraded. Updated dynamically with live CEX tickers.
 */
export const FALLBACK_USD_PRICES: Record<string, string> = {
  USD: "1",
  USDT: "1",
  USDC: "1",
  EUR: "1.08",
  // Approximately 85,000 IRT / USD
  IRT: "0.0000117647",
  ETH: "3200",
  WETH: "3200",
  WBTC: "96000",
  BTC: "96000",
  ARB: "0.85",
  OP: "1.75",
  LINK: "22",
  UNI: "12.5",
  SOL: "195",
  TON: "5.2",
  TRX: "0.24",
};

export const getAssetDecimals = (asset: AssetSymbol): number =>
  ASSET_DECIMALS[asset.toUpperCase()] ?? 18;
