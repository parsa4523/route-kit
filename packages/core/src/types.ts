export type VenueKind = "bank" | "cex" | "wallet";

export type EvmChainId = "ethereum" | "arbitrum" | "base" | "optimism";
export type NonEvmChainId = "tron" | "ton" | "solana";
export type ChainId = EvmChainId | NonEvmChainId;

export type ExchangeId = "wallex" | "bitpin" | "pingi" | "kraken";
export type DexProtocolId = "uniswap-v3" | "uniswap-v2" | "aerodrome";
export type BridgeId = "across" | "cctp";

export type FiatCurrency = "IRT" | "USD" | "EUR";
export type AssetSymbol = string;

export type QuoteMode = "exact-in" | "exact-out";
export type RankBy = "cheapest" | "fastest" | "balanced";
export type OrderType = "taker" | "maker";

export interface GraphNode {
  id: string;
  venueKind: VenueKind;
  venueId: string;
  asset: AssetSymbol;
  decimals: number;
  address?: `0x${string}`;
  displaySymbol?: string;
}

export type EdgeKind =
  | "fiat_deposit"
  | "fiat_withdraw"
  | "cex_trade"
  | "cex_withdraw"
  | "cex_deposit"
  | "dex_swap"
  | "bridge";

export type FeeKind =
  | "fiat_rail"
  | "trading"
  | "withdrawal"
  | "gas"
  | "l1_data_gas"
  | "dex_pool"
  | "bridge"
  | "slippage";

export interface FeeItem {
  kind: FeeKind;
  label: string;
  amount: string;
  asset: AssetSymbol;
  amountInSourceUnit?: string;
  rateBps?: number;
}

export type QuoteSource = "live" | "estimated" | "fallback";

export interface EdgeQuote {
  edgeId: string;
  amountIn: string;
  amountOut: string;
  effectiveRate: string;
  fees: FeeItem[];
  priceImpactBps: number;
  estimatedSeconds: number;
  source: QuoteSource;
  warnings: string[];
  meta?: Record<string, unknown>;
}

export interface RouteStep {
  edgeId: string;
  kind: EdgeKind;
  from: string;
  to: string;
  venue: string;
  protocol?: string;
  label: string;
  amountIn: string;
  amountOut: string;
  assetIn: AssetSymbol;
  assetOut: AssetSymbol;
  effectiveRate: string;
  fees: FeeItem[];
  priceImpactBps: number;
  estimatedSeconds: number;
  source: QuoteSource;
  warnings: string[];
  meta?: Record<string, unknown>;
}

export interface RouteFilters {
  includeExchanges?: ExchangeId[];
  excludeExchanges?: ExchangeId[];
  includeChains?: ChainId[];
  excludeChains?: ChainId[];
  includeDexes?: DexProtocolId[];
  excludeDexes?: DexProtocolId[];
  includeBridges?: BridgeId[];
  excludeBridges?: BridgeId[];
  defiOnly?: boolean;
}

export interface ExchangeFeeTier {
  makerBps?: number;
  takerBps?: number;
}

export interface QuoteRequest {
  from: string;
  to: string;
  amount: string;
  mode: QuoteMode;
  rankBy?: RankBy;
  orderType?: OrderType;
  maxRoutes?: number;
  maxHops?: number;
  filters?: RouteFilters;
  includeApprovalGas?: boolean;
  userFeeTiers?: Partial<Record<ExchangeId, ExchangeFeeTier>>;
  customRpcs?: Partial<Record<EvmChainId, string>>;
}

export type RouteTag = "cheapest" | "fastest" | "direct";
export type RouteConfidence = "live" | "partial" | "estimated";

export interface RouteResult {
  id: string;
  rank: number;
  tags: RouteTag[];
  amountIn: string;
  amountOut: string;
  effectivePrice: string;
  totalFeePercent: string;
  totalEstimatedSeconds: number;
  steps: RouteStep[];
  confidence: RouteConfidence;
}

export interface DegradedAdapterInfo {
  adapter: string;
  reason: string;
  usedFallback: boolean;
}

export interface QuoteTelemetry {
  evaluatedPaths: number;
  lazyRounds: number;
  rpcCalls: number;
  multicallBatches: number;
  httpCalls: number;
  cacheHits: number;
  cacheMisses: number;
  durationMs: number;
  degradedAdapters: DegradedAdapterInfo[];
}

export interface QuoteResponse {
  request: {
    from: string;
    to: string;
    amount: string;
    mode: QuoteMode;
    rankBy: RankBy;
    orderType: OrderType;
  };
  routes: RouteResult[];
  telemetry: QuoteTelemetry;
  timestamp: string;
}

export interface CacheStore {
  get: <T>(key: string) => Promise<T | null>;
  set: <T>(key: string, value: T, ttlSeconds: number) => Promise<void>;
}

export interface OrderbookLevel {
  price: string;
  quantity: string;
}

export interface OrderbookSnapshot {
  pair: string;
  base: AssetSymbol;
  quote: AssetSymbol;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  timestamp: number;
  source: QuoteSource;
}

export interface MarketTicker {
  pair: string;
  base: AssetSymbol;
  quote: AssetSymbol;
  bid: string;
  ask: string;
  last: string;
  volume24hQuote?: string;
  isZeroFee?: boolean;
  source: QuoteSource;
}

export interface NetworkFeeSchedule {
  asset: AssetSymbol;
  chain: ChainId;
  withdrawFee: string;
  minWithdraw: string;
  minDeposit: string;
  depositActive: boolean;
  withdrawActive: boolean;
  estimatedWithdrawSeconds: number;
  estimatedDepositSeconds: number;
  source: QuoteSource;
}

export interface GraphEdge {
  id: string;
  kind: EdgeKind;
  from: string;
  to: string;
  venue: string;
  protocol?: string;
  label: string;
  assetIn: AssetSymbol;
  assetOut: AssetSymbol;
  isDynamic: boolean;
  estimatedSeconds: number;
  exchangeId?: ExchangeId;
  chainId?: ChainId;
  toChainId?: ChainId;
  dexProtocol?: DexProtocolId;
  bridgeId?: BridgeId;
  pair?: string;
  tradeSide?: "buy" | "sell";
  baseAsset?: AssetSymbol;
  quoteAsset?: AssetSymbol;
  /** Optimistic reference price (assetOut per 1 assetIn) */
  referenceRate: string;
  /** Structural fixed fee in assetIn (or assetOut when fixedFeeInOutAsset=true) */
  fixedFee: string;
  fixedFeeInOutAsset?: boolean;
  /** Proportional fee in basis points */
  feeBps: number;
  /** Min input amount required */
  minAmount?: string;
  /** Max fee cap in assetIn (e.g. fiat rails) */
  maxFeeCap?: string;
  /** Min fee floor in assetIn */
  minFeeFloor?: string;
  /** Expected liquidity depth in USD for size-aware slippage heuristic */
  estimatedDepthUsd?: number;
  source: QuoteSource;
  warnings: string[];
  meta?: Record<string, unknown>;
}

export interface AdapterHealthStatus {
  adapter: string;
  kind: "cex" | "evm" | "bridge" | "fiat";
  status: "healthy" | "degraded" | "open";
  failures: number;
  lastError?: string;
  lastSuccessAt?: string;
  circuitOpenUntil?: string;
}

export interface DemoPreset {
  id: string;
  label: string;
  description: string;
  from: string;
  to: string;
  amount: string;
  mode: QuoteMode;
  filters?: RouteFilters;
}

export interface RouteKitMeta {
  exchanges: {
    id: ExchangeId;
    name: string;
    region: "iran" | "global";
    fiatCurrencies: FiatCurrency[];
    defaultMakerBps: number;
    defaultTakerBps: number;
    supportsOrderbook: boolean;
  }[];
  chains: {
    id: ChainId;
    name: string;
    evmChainId?: number;
    isEvm: boolean;
    supportsDex: boolean;
    nativeAsset: AssetSymbol;
    supportedAssets: AssetSymbol[];
  }[];
  dexes: {
    id: DexProtocolId;
    name: string;
    chains: EvmChainId[];
  }[];
  bridges: {
    id: BridgeId;
    name: string;
    chains: EvmChainId[];
    assets: AssetSymbol[];
  }[];
  fiatRails: {
    currency: FiatCurrency;
    name: string;
    depositLabel: string;
    withdrawLabel: string;
  }[];
  hubAssets: AssetSymbol[];
  presets: DemoPreset[];
}

export const EVM_CHAIN_IDS: readonly EvmChainId[] = [
  "ethereum",
  "arbitrum",
  "base",
  "optimism",
] as const;

export const NON_EVM_CHAIN_IDS: readonly NonEvmChainId[] = [
  "tron",
  "ton",
  "solana",
] as const;

export const ALL_CHAIN_IDS: readonly ChainId[] = [
  ...EVM_CHAIN_IDS,
  ...NON_EVM_CHAIN_IDS,
] as const;

export const ALL_EXCHANGE_IDS: readonly ExchangeId[] = [
  "wallex",
  "bitpin",
  "pingi",
  "kraken",
] as const;

export const ALL_DEX_IDS: readonly DexProtocolId[] = [
  "uniswap-v3",
  "uniswap-v2",
  "aerodrome",
] as const;

export const ALL_BRIDGE_IDS: readonly BridgeId[] = ["across", "cctp"] as const;

export const HUB_ASSETS: readonly AssetSymbol[] = [
  "USDT",
  "USDC",
  "ETH",
  "WBTC",
] as const;

export const isEvmChain = (chain: string): chain is EvmChainId =>
  (EVM_CHAIN_IDS as readonly string[]).includes(chain);

export const isExchangeId = (value: string): value is ExchangeId =>
  (ALL_EXCHANGE_IDS as readonly string[]).includes(value);

export const isChainId = (value: string): value is ChainId =>
  (ALL_CHAIN_IDS as readonly string[]).includes(value);

export const isErc20Address = (value: string): value is `0x${string}` =>
  /^0x[a-fA-F0-9]{40}$/u.test(value);
