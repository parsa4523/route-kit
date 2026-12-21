import type { AssetSymbol, DexProtocolId, EvmChainId } from "../types";

export const MULTICALL3_ADDRESS: `0x${string}` =
  "0xcA11bde05977b3631167028862bE2a173976CA11";

export const OP_STACK_GAS_PRICE_ORACLE: `0x${string}` =
  "0x420000000000000000000000000000000000000F";

export const ARBITRUM_GAS_INFO_PRECOMPILE: `0x${string}` =
  "0x000000000000000000000000000000000000006C";

export const PUBLIC_RPC_URLS: Record<EvmChainId, readonly string[]> = {
  ethereum: [
    "https://ethereum-rpc.publicnode.com",
    "https://eth.llamarpc.com",
    "https://rpc.ankr.com/eth",
  ],
  arbitrum: [
    "https://arb1.arbitrum.io/rpc",
    "https://arbitrum-one-rpc.publicnode.com",
    "https://arbitrum.llamarpc.com",
  ],
  base: [
    "https://mainnet.base.org",
    "https://base-rpc.publicnode.com",
    "https://base.llamarpc.com",
  ],
  optimism: [
    "https://mainnet.optimism.io",
    "https://optimism-rpc.publicnode.com",
    "https://optimism.llamarpc.com",
  ],
};

export const UNISWAP_V3_QUOTER_V2: Record<EvmChainId, `0x${string}`> = {
  ethereum: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  arbitrum: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
  base: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
  optimism: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
};

export const UNISWAP_V3_FEE_TIERS = [100, 500, 3000, 10_000] as const;

export interface StaticReservePool {
  chain: EvmChainId;
  protocol: Extract<DexProtocolId, "uniswap-v2" | "aerodrome">;
  address: `0x${string}`;
  token0: AssetSymbol;
  token1: AssetSymbol;
  stable: boolean;
  feeBps: number;
}

/**
 * Canonical Uniswap v2 (Ethereum) and Aerodrome (Base) liquidity pools
 * queried via Multicall3 getReserves().
 */
export const STATIC_RESERVE_POOLS: readonly StaticReservePool[] = [
  {
    chain: "ethereum",
    protocol: "uniswap-v2",
    address: "0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc",
    token0: "USDC",
    token1: "ETH",
    stable: false,
    feeBps: 30,
  },
  {
    chain: "ethereum",
    protocol: "uniswap-v2",
    address: "0x0d4a11d5EEaaC28EC3F61d100daF4d40471f1852",
    token0: "ETH",
    token1: "USDT",
    stable: false,
    feeBps: 30,
  },
  {
    chain: "ethereum",
    protocol: "uniswap-v2",
    address: "0xBb2b8038A1640196fbe3E38816f3e67cbb72D940",
    token0: "WBTC",
    token1: "ETH",
    stable: false,
    feeBps: 30,
  },
  {
    chain: "base",
    protocol: "aerodrome",
    address: "0xCdaC0d6C6C59727A65F871236158354540072009",
    token0: "ETH",
    token1: "USDC",
    stable: false,
    feeBps: 30,
  },
  {
    chain: "base",
    protocol: "aerodrome",
    address: "0x27a8Afa3Bd49406e48a074350fB7b2020c43B2bD",
    token0: "USDC",
    token1: "USDT",
    stable: true,
    feeBps: 4,
  },
] as const;

export const CHAIN_DEX_PROTOCOLS: Record<EvmChainId, DexProtocolId[]> = {
  ethereum: ["uniswap-v3", "uniswap-v2"],
  arbitrum: ["uniswap-v3"],
  base: ["uniswap-v3", "aerodrome"],
  optimism: ["uniswap-v3"],
};

export const ESTIMATED_SWAP_GAS_UNITS: Record<DexProtocolId, bigint> = {
  "uniswap-v3": 145_000n,
  "uniswap-v2": 115_000n,
  aerodrome: 135_000n,
};

export const ERC20_APPROVAL_GAS_UNITS = 48_000n;

export const CHAIN_BLOCK_SECONDS: Record<EvmChainId, number> = {
  ethereum: 12,
  arbitrum: 2,
  base: 2,
  optimism: 2,
};

export const FALLBACK_GAS_PRICE_GWEI: Record<EvmChainId, number> = {
  ethereum: 15,
  arbitrum: 0.05,
  base: 0.02,
  optimism: 0.02,
};

export const FALLBACK_L1_DATA_FEE_ETH: Record<EvmChainId, string> = {
  ethereum: "0",
  arbitrum: "0.000018",
  base: "0.000004",
  optimism: "0.000005",
};

/**
 * Sample swap calldata (~228 bytes) passed to OP Stack GasPriceOracle.getL1Fee()
 */
export const SAMPLE_SWAP_CALLDATA: `0x${string}` =
  "0x04e45aaf000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913000000000000000000000000420000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000001f40000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000003b9aca000000000000000000000000000000000000000000000000000000000000000000";

export const ACROSS_SUPPORTED_ASSETS: readonly AssetSymbol[] = [
  "USDC",
  "USDT",
  "ETH",
] as const;

export const CCTP_SUPPORTED_ASSETS: readonly AssetSymbol[] = ["USDC"] as const;
