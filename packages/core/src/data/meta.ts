import type { DemoPreset, RouteKitMeta } from "../types";
import { HUB_ASSETS } from "../types";
import { EXCHANGE_DEFAULTS } from "./cex-fallback";
import {
  ACROSS_SUPPORTED_ASSETS,
  CCTP_SUPPORTED_ASSETS,
  CHAIN_DEX_PROTOCOLS,
} from "./evm-config";
import { CHAIN_SUPPORTED_ASSETS, EVM_CHAIN_NUMERIC_IDS } from "./tokens";

export const DEMO_PRESETS: readonly DemoPreset[] = [
  {
    id: "irt-to-base-eth",
    label: "50M IRT -> ETH on Base",
    description:
      "Iranian Toman bank transfer to ETH on Base across Iranian CEXs, L2 withdrawals & DEXs",
    from: "bank:IRT",
    to: "wallet:base:ETH",
    amount: "50000000",
    mode: "exact-in",
  },
  {
    id: "irt-to-tron-usdt",
    label: "100M IRT -> USDT on Tron",
    description:
      "Compare Wallex, Bitpin, and Pingi orderbook depth + TRC20 withdrawal fees",
    from: "bank:IRT",
    to: "wallet:tron:USDT",
    amount: "100000000",
    mode: "exact-in",
  },
  {
    id: "usd-to-arb",
    label: "$1,000 USD -> ARB on Arbitrum",
    description:
      "USD bank transfer via Kraken direct ARB vs USDC/ETH + Uniswap v3 on Arbitrum",
    from: "bank:USD",
    to: "wallet:arbitrum:ARB",
    amount: "1000",
    mode: "exact-in",
  },
  {
    id: "arb-usdc-to-base-usdc",
    label: "500 USDC Arbitrum -> Base",
    description:
      "Pure DeFi cross-chain routing comparing Across bridge vs CCTP & direct swaps",
    from: "wallet:arbitrum:USDC",
    to: "wallet:base:USDC",
    amount: "500",
    mode: "exact-in",
    filters: {
      defiOnly: true,
    },
  },
] as const;

export const getRouteKitMeta = (): RouteKitMeta => ({
  exchanges: [
    {
      id: "wallex",
      name: EXCHANGE_DEFAULTS.wallex.name,
      region: "iran",
      fiatCurrencies: ["IRT"],
      defaultMakerBps: EXCHANGE_DEFAULTS.wallex.defaultMakerBps,
      defaultTakerBps: EXCHANGE_DEFAULTS.wallex.defaultTakerBps,
      supportsOrderbook: true,
    },
    {
      id: "bitpin",
      name: EXCHANGE_DEFAULTS.bitpin.name,
      region: "iran",
      fiatCurrencies: ["IRT"],
      defaultMakerBps: EXCHANGE_DEFAULTS.bitpin.defaultMakerBps,
      defaultTakerBps: EXCHANGE_DEFAULTS.bitpin.defaultTakerBps,
      supportsOrderbook: true,
    },
    {
      id: "pingi",
      name: EXCHANGE_DEFAULTS.pingi.name,
      region: "iran",
      fiatCurrencies: ["IRT"],
      defaultMakerBps: EXCHANGE_DEFAULTS.pingi.defaultMakerBps,
      defaultTakerBps: EXCHANGE_DEFAULTS.pingi.defaultTakerBps,
      supportsOrderbook: false,
    },
    {
      id: "kraken",
      name: EXCHANGE_DEFAULTS.kraken.name,
      region: "global",
      fiatCurrencies: ["USD", "EUR"],
      defaultMakerBps: EXCHANGE_DEFAULTS.kraken.defaultMakerBps,
      defaultTakerBps: EXCHANGE_DEFAULTS.kraken.defaultTakerBps,
      supportsOrderbook: true,
    },
  ],
  chains: [
    {
      id: "ethereum",
      name: "Ethereum",
      evmChainId: EVM_CHAIN_NUMERIC_IDS.ethereum,
      isEvm: true,
      supportsDex: true,
      nativeAsset: "ETH",
      supportedAssets: CHAIN_SUPPORTED_ASSETS.ethereum,
    },
    {
      id: "arbitrum",
      name: "Arbitrum One",
      evmChainId: EVM_CHAIN_NUMERIC_IDS.arbitrum,
      isEvm: true,
      supportsDex: true,
      nativeAsset: "ETH",
      supportedAssets: CHAIN_SUPPORTED_ASSETS.arbitrum,
    },
    {
      id: "base",
      name: "Base",
      evmChainId: EVM_CHAIN_NUMERIC_IDS.base,
      isEvm: true,
      supportsDex: true,
      nativeAsset: "ETH",
      supportedAssets: CHAIN_SUPPORTED_ASSETS.base,
    },
    {
      id: "optimism",
      name: "Optimism",
      evmChainId: EVM_CHAIN_NUMERIC_IDS.optimism,
      isEvm: true,
      supportsDex: true,
      nativeAsset: "ETH",
      supportedAssets: CHAIN_SUPPORTED_ASSETS.optimism,
    },
    {
      id: "tron",
      name: "Tron",
      isEvm: false,
      supportsDex: false,
      nativeAsset: "TRX",
      supportedAssets: CHAIN_SUPPORTED_ASSETS.tron,
    },
    {
      id: "ton",
      name: "TON",
      isEvm: false,
      supportsDex: false,
      nativeAsset: "TON",
      supportedAssets: CHAIN_SUPPORTED_ASSETS.ton,
    },
    {
      id: "solana",
      name: "Solana",
      isEvm: false,
      supportsDex: false,
      nativeAsset: "SOL",
      supportedAssets: CHAIN_SUPPORTED_ASSETS.solana,
    },
  ],
  dexes: [
    {
      id: "uniswap-v3",
      name: "Uniswap v3",
      chains: (
        Object.entries(CHAIN_DEX_PROTOCOLS) as [
          "ethereum" | "arbitrum" | "base" | "optimism",
          string[],
        ][]
      )
        .filter(([, protos]) => protos.includes("uniswap-v3"))
        .map(([chain]) => chain),
    },
    {
      id: "uniswap-v2",
      name: "Uniswap v2",
      chains: ["ethereum"],
    },
    {
      id: "aerodrome",
      name: "Aerodrome",
      chains: ["base"],
    },
  ],
  bridges: [
    {
      id: "across",
      name: "Across Protocol",
      chains: ["ethereum", "arbitrum", "base", "optimism"],
      assets: [...ACROSS_SUPPORTED_ASSETS],
    },
    {
      id: "cctp",
      name: "Circle CCTP",
      chains: ["ethereum", "arbitrum", "base", "optimism"],
      assets: [...CCTP_SUPPORTED_ASSETS],
    },
  ],
  fiatRails: [
    {
      currency: "IRT",
      name: "Iranian Toman",
      depositLabel: "Shetab Gateway",
      withdrawLabel: "Paya / Satna",
    },
    {
      currency: "USD",
      name: "US Dollar",
      depositLabel: "ACH / Plaid",
      withdrawLabel: "FedWire / ACH",
    },
    {
      currency: "EUR",
      name: "Euro",
      depositLabel: "SEPA Instant",
      withdrawLabel: "SEPA Instant",
    },
  ],
  hubAssets: [...HUB_ASSETS],
  presets: [...DEMO_PRESETS],
});
