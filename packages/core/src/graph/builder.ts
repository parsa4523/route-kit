import { EXCHANGE_DEFAULTS } from "../data/cex-fallback";
import {
  ACROSS_SUPPORTED_ASSETS,
  CCTP_SUPPORTED_ASSETS,
  CHAIN_BLOCK_SECONDS,
  CHAIN_DEX_PROTOCOLS,
  FALLBACK_GAS_PRICE_GWEI,
  FALLBACK_L1_DATA_FEE_ETH,
  STATIC_RESERVE_POOLS,
} from "../data/evm-config";
import { FIAT_RAIL_RULES } from "../data/fiat-rails";
import {
  CHAIN_SUPPORTED_ASSETS,
  EVM_TOKENS,
  getAssetDecimals,
} from "../data/tokens";
import { getUsdPrice } from "../engine/transfer";
import type { PriceMap } from "../engine/transfer";
import {
  Decimal,
  ONE,
  formatDecimal,
  isPositive,
  toDecimal,
} from "../math/decimal";
import type { ParsedNode } from "../schemas";
import type {
  AssetSymbol,
  BridgeId,
  ChainId,
  DexProtocolId,
  EvmChainId,
  ExchangeFeeTier,
  ExchangeId,
  GraphEdge,
  GraphNode,
  MarketTicker,
  NetworkFeeSchedule,
  OrderType,
  RouteFilters,
} from "../types";
import {
  ALL_BRIDGE_IDS,
  ALL_CHAIN_IDS,
  ALL_DEX_IDS,
  ALL_EXCHANGE_IDS,
  EVM_CHAIN_IDS,
  HUB_ASSETS,
  isErc20Address,
  isEvmChain,
} from "../types";

export interface ResolvedFilters {
  exchanges: Set<ExchangeId>;
  chains: Set<ChainId>;
  dexes: Set<DexProtocolId>;
  bridges: Set<BridgeId>;
  defiOnly: boolean;
}

const buildFilteredSet = <T extends string>(
  defaults: readonly T[],
  include?: T[],
  exclude?: T[]
): Set<T> => {
  const result = new Set<T>(include === undefined ? defaults : include);
  if (exclude) {
    for (const item of exclude) {
      result.delete(item);
    }
  }
  return result;
};

export const resolveFilters = (
  filters: RouteFilters | undefined,
  fromNode: ParsedNode,
  toNode: ParsedNode
): ResolvedFilters => {
  const defiOnly = Boolean(filters?.defiOnly);
  const exchanges = defiOnly
    ? new Set<ExchangeId>()
    : buildFilteredSet(
        ALL_EXCHANGE_IDS,
        filters?.includeExchanges,
        filters?.excludeExchanges
      );

  if (!defiOnly) {
    if (fromNode.venueKind === "cex") {
      exchanges.add(fromNode.venueId as ExchangeId);
    }
    if (toNode.venueKind === "cex") {
      exchanges.add(toNode.venueId as ExchangeId);
    }
  }

  const chains = buildFilteredSet(
    ALL_CHAIN_IDS,
    filters?.includeChains,
    filters?.excludeChains
  );
  if (fromNode.venueKind === "wallet") {
    chains.add(fromNode.venueId as ChainId);
  }
  if (toNode.venueKind === "wallet") {
    chains.add(toNode.venueId as ChainId);
  }

  const dexes = buildFilteredSet(
    ALL_DEX_IDS,
    filters?.includeDexes,
    filters?.excludeDexes
  );
  const bridges = buildFilteredSet(
    ALL_BRIDGE_IDS,
    filters?.includeBridges,
    filters?.excludeBridges
  );

  return { exchanges, chains, dexes, bridges, defiOnly };
};

export interface CustomTokenMetadata {
  chain: EvmChainId;
  address: `0x${string}`;
  symbol: string;
  decimals: number;
  usdPrice?: string;
}

export interface ExchangeMarketData {
  tickers: MarketTicker[];
  networks: NetworkFeeSchedule[];
}

export interface LiquidityGraph {
  nodes: Map<string, GraphNode>;
  edges: Map<string, GraphEdge>;
  adjacency: Map<string, GraphEdge[]>;
}

export interface BuildGraphInput {
  fromNode: ParsedNode;
  toNode: ParsedNode;
  filters: ResolvedFilters;
  orderType: OrderType;
  userFeeTiers?: Partial<Record<ExchangeId, ExchangeFeeTier>>;
  exchangeData: Partial<Record<ExchangeId, ExchangeMarketData>>;
  prices: PriceMap;
  customTokens?: CustomTokenMetadata[];
}

const addNode = (nodes: Map<string, GraphNode>, node: GraphNode): void => {
  if (!nodes.has(node.id)) {
    nodes.set(node.id, node);
  }
};

const addEdge = (
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  edge: GraphEdge
): void => {
  if (edges.has(edge.id)) {
    return;
  }
  edges.set(edge.id, edge);
  const list = adjacency.get(edge.from);
  if (list) {
    list.push(edge);
  } else {
    adjacency.set(edge.from, [edge]);
  }
};

const getExchangeFeeBps = (
  exchange: ExchangeId,
  orderType: OrderType,
  isZeroFee: boolean | undefined,
  userFeeTiers?: Partial<Record<ExchangeId, ExchangeFeeTier>>
): number => {
  if (isZeroFee) {
    return 0;
  }
  const override = userFeeTiers?.[exchange];
  if (orderType === "maker") {
    return override?.makerBps ?? EXCHANGE_DEFAULTS[exchange].defaultMakerBps;
  }
  return override?.takerBps ?? EXCHANGE_DEFAULTS[exchange].defaultTakerBps;
};

const estimateDexGasFixedFeeInAsset = (
  chain: EvmChainId,
  assetIn: AssetSymbol,
  prices: PriceMap
): string => {
  const gasPriceGwei = FALLBACK_GAS_PRICE_GWEI[chain];
  const execEth = new Decimal(gasPriceGwei).mul(145_000).div(1e9);
  const l1Eth = toDecimal(FALLBACK_L1_DATA_FEE_ETH[chain]);
  const totalEth = execEth.plus(l1Eth);
  const ethUsd = getUsdPrice("ETH", prices);
  const assetUsd = getUsdPrice(assetIn, prices);
  if (!isPositive(assetUsd)) {
    return "0";
  }
  return formatDecimal(totalEth.mul(ethUsd).div(assetUsd), 10);
};

const getAllowedIntermediates = (
  fromNode: ParsedNode,
  toNode: ParsedNode
): Set<AssetSymbol> =>
  new Set<AssetSymbol>([...HUB_ASSETS, fromNode.asset, toNode.asset]);

const addFiatEdges = (
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  filters: ResolvedFilters
): void => {
  if (filters.defiOnly) {
    return;
  }
  for (const rule of FIAT_RAIL_RULES) {
    if (!filters.exchanges.has(rule.exchange)) {
      continue;
    }
    const bankId = `bank:${rule.currency}`;
    const cexId = `cex:${rule.exchange}:${rule.currency}`;

    addNode(nodes, {
      id: bankId,
      venueKind: "bank",
      venueId: "bank",
      asset: rule.currency,
      decimals: getAssetDecimals(rule.currency),
    });
    addNode(nodes, {
      id: cexId,
      venueKind: "cex",
      venueId: rule.exchange,
      asset: rule.currency,
      decimals: getAssetDecimals(rule.currency),
    });

    const isDeposit = rule.direction === "deposit";
    const exName = EXCHANGE_DEFAULTS[rule.exchange].name;
    addEdge(edges, adjacency, {
      id: isDeposit
        ? `fiat_deposit:${rule.currency}:${rule.exchange}`
        : `fiat_withdraw:${rule.exchange}:${rule.currency}`,
      kind: isDeposit ? "fiat_deposit" : "fiat_withdraw",
      from: isDeposit ? bankId : cexId,
      to: isDeposit ? cexId : bankId,
      venue: exName,
      protocol: rule.railName,
      label: isDeposit
        ? `${rule.railName} deposit to ${exName}`
        : `${rule.railName} withdrawal from ${exName}`,
      assetIn: rule.currency,
      assetOut: rule.currency,
      isDynamic: false,
      estimatedSeconds: rule.estimatedSeconds,
      exchangeId: rule.exchange,
      referenceRate: "1",
      fixedFee: rule.fixedFee,
      feeBps: rule.feeBps,
      minFeeFloor: rule.minFeeFloor,
      maxFeeCap: rule.maxFeeCap,
      minAmount: rule.minAmount,
      source: "live",
      warnings: [],
    });
  }
};

const addCexTradeEdgesForExchange = (
  exchange: ExchangeId,
  tickers: MarketTicker[],
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  input: BuildGraphInput,
  allowedAssets: Set<AssetSymbol>
): void => {
  const exchangeName = EXCHANGE_DEFAULTS[exchange].name;

  for (const ticker of tickers) {
    const base = ticker.base.toUpperCase();
    const quote = ticker.quote.toUpperCase();
    const isFiatQuote = quote === "IRT" || quote === "USD" || quote === "EUR";
    if (
      !allowedAssets.has(base) ||
      (!allowedAssets.has(quote) && !isFiatQuote)
    ) {
      continue;
    }

    const ask = toDecimal(ticker.ask);
    const bid = toDecimal(ticker.bid);
    if (!isPositive(ask) || !isPositive(bid)) {
      continue;
    }

    const baseNodeId = `cex:${exchange}:${base}`;
    const quoteNodeId = `cex:${exchange}:${quote}`;

    addNode(nodes, {
      id: baseNodeId,
      venueKind: "cex",
      venueId: exchange,
      asset: base,
      decimals: getAssetDecimals(base),
    });
    addNode(nodes, {
      id: quoteNodeId,
      venueKind: "cex",
      venueId: exchange,
      asset: quote,
      decimals: getAssetDecimals(quote),
    });

    const feeBps = getExchangeFeeBps(
      exchange,
      input.orderType,
      ticker.isZeroFee,
      input.userFeeTiers
    );
    const estSeconds = input.orderType === "maker" ? 120 : 15;
    const depthUsd = exchange === "kraken" ? 500_000 : 120_000;

    addEdge(edges, adjacency, {
      id: `cex_trade:${exchange}:${ticker.pair}:buy`,
      kind: "cex_trade",
      from: quoteNodeId,
      to: baseNodeId,
      venue: exchangeName,
      protocol: ticker.pair,
      label: `Buy ${base} with ${quote} on ${exchangeName}`,
      assetIn: quote,
      assetOut: base,
      isDynamic: true,
      estimatedSeconds: estSeconds,
      exchangeId: exchange,
      pair: ticker.pair,
      tradeSide: "buy",
      baseAsset: base,
      quoteAsset: quote,
      referenceRate: formatDecimal(ONE.div(ask), 12),
      fixedFee: "0",
      feeBps,
      estimatedDepthUsd: depthUsd,
      source: ticker.source,
      warnings: [],
    });

    addEdge(edges, adjacency, {
      id: `cex_trade:${exchange}:${ticker.pair}:sell`,
      kind: "cex_trade",
      from: baseNodeId,
      to: quoteNodeId,
      venue: exchangeName,
      protocol: ticker.pair,
      label: `Sell ${base} for ${quote} on ${exchangeName}`,
      assetIn: base,
      assetOut: quote,
      isDynamic: true,
      estimatedSeconds: estSeconds,
      exchangeId: exchange,
      pair: ticker.pair,
      tradeSide: "sell",
      baseAsset: base,
      quoteAsset: quote,
      referenceRate: formatDecimal(bid, 12),
      fixedFee: "0",
      feeBps,
      estimatedDepthUsd: depthUsd,
      source: ticker.source,
      warnings: [],
    });
  }
};

const addCexNetworkEdgesForExchange = (
  exchange: ExchangeId,
  networks: NetworkFeeSchedule[],
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  input: BuildGraphInput,
  allowedAssets: Set<AssetSymbol>
): void => {
  const exchangeName = EXCHANGE_DEFAULTS[exchange].name;

  for (const net of networks) {
    const asset = net.asset.toUpperCase();
    if (!input.filters.chains.has(net.chain) || !allowedAssets.has(asset)) {
      continue;
    }

    const cexNodeId = `cex:${exchange}:${asset}`;
    const walletNodeId = `wallet:${net.chain}:${asset}`;

    addNode(nodes, {
      id: cexNodeId,
      venueKind: "cex",
      venueId: exchange,
      asset,
      decimals: getAssetDecimals(asset),
    });
    addNode(nodes, {
      id: walletNodeId,
      venueKind: "wallet",
      venueId: net.chain,
      asset,
      decimals: getAssetDecimals(asset),
    });

    if (net.withdrawActive) {
      addEdge(edges, adjacency, {
        id: `cex_withdraw:${exchange}:${net.chain}:${asset}`,
        kind: "cex_withdraw",
        from: cexNodeId,
        to: walletNodeId,
        venue: exchangeName,
        protocol: net.chain,
        label: `Withdraw ${asset} from ${exchangeName} to ${net.chain}`,
        assetIn: asset,
        assetOut: asset,
        isDynamic: false,
        estimatedSeconds: net.estimatedWithdrawSeconds,
        exchangeId: exchange,
        chainId: net.chain,
        referenceRate: "1",
        fixedFee: net.withdrawFee,
        feeBps: 0,
        minAmount: net.minWithdraw,
        source: net.source,
        warnings:
          net.source === "fallback"
            ? [`Using cached withdrawal fee table for ${exchangeName}`]
            : [],
      });
    }

    if (net.depositActive) {
      addEdge(edges, adjacency, {
        id: `cex_deposit:${net.chain}:${exchange}:${asset}`,
        kind: "cex_deposit",
        from: walletNodeId,
        to: cexNodeId,
        venue: exchangeName,
        protocol: net.chain,
        label: `Deposit ${asset} from ${net.chain} to ${exchangeName}`,
        assetIn: asset,
        assetOut: asset,
        isDynamic: false,
        estimatedSeconds: net.estimatedDepositSeconds,
        exchangeId: exchange,
        chainId: net.chain,
        referenceRate: "1",
        fixedFee: isEvmChain(net.chain)
          ? estimateDexGasFixedFeeInAsset(net.chain, asset, input.prices)
          : "0",
        feeBps: 0,
        minAmount: net.minDeposit,
        source: net.source,
        warnings: [],
      });
    }
  }
};

const addCexEdges = (
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  input: BuildGraphInput,
  allowedAssets: Set<AssetSymbol>
): void => {
  if (input.filters.defiOnly) {
    return;
  }

  for (const exchange of input.filters.exchanges) {
    const data = input.exchangeData[exchange];
    if (!data) {
      continue;
    }
    addCexTradeEdgesForExchange(
      exchange,
      data.tickers,
      nodes,
      edges,
      adjacency,
      input,
      allowedAssets
    );
    addCexNetworkEdgesForExchange(
      exchange,
      data.networks,
      nodes,
      edges,
      adjacency,
      input,
      allowedAssets
    );
  }
};

const addUniV3CuratedEdges = (
  chain: EvmChainId,
  curatedAssets: AssetSymbol[],
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  prices: PriceMap
): void => {
  for (const assetIn of curatedAssets) {
    for (const assetOut of curatedAssets) {
      if (assetIn === assetOut) {
        continue;
      }
      const inIsHub = (HUB_ASSETS as readonly string[]).includes(assetIn);
      const outIsHub = (HUB_ASSETS as readonly string[]).includes(assetOut);
      if (!inIsHub && !outIsHub) {
        continue;
      }
      const priceIn = getUsdPrice(assetIn, prices);
      const priceOut = getUsdPrice(assetOut, prices);
      if (!isPositive(priceIn) || !isPositive(priceOut)) {
        continue;
      }
      const isStablePair =
        (assetIn === "USDC" || assetIn === "USDT") &&
        (assetOut === "USDC" || assetOut === "USDT");

      addEdge(edges, adjacency, {
        id: `dex_swap:${chain}:uniswap-v3:${assetIn}:${assetOut}`,
        kind: "dex_swap",
        from: `wallet:${chain}:${assetIn}`,
        to: `wallet:${chain}:${assetOut}`,
        venue: `Uniswap v3 (${chain})`,
        protocol: "uniswap-v3",
        label: `Swap ${assetIn} -> ${assetOut} on Uniswap v3 (${chain})`,
        assetIn,
        assetOut,
        isDynamic: true,
        estimatedSeconds: CHAIN_BLOCK_SECONDS[chain] * 2,
        chainId: chain,
        dexProtocol: "uniswap-v3",
        referenceRate: formatDecimal(priceIn.div(priceOut), 12),
        fixedFee: estimateDexGasFixedFeeInAsset(chain, assetIn, prices),
        feeBps: isStablePair ? 1 : 5,
        estimatedDepthUsd: 2_000_000,
        source: "estimated",
        warnings: [],
      });
    }
  }
};

const addStaticReserveEdges = (
  chain: EvmChainId,
  protocol: DexProtocolId,
  allowedAssets: Set<AssetSymbol>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  prices: PriceMap
): void => {
  const venueName = protocol === "aerodrome" ? "Aerodrome" : "Uniswap v2";
  for (const pool of STATIC_RESERVE_POOLS) {
    if (
      pool.chain !== chain ||
      pool.protocol !== protocol ||
      !allowedAssets.has(pool.token0) ||
      !allowedAssets.has(pool.token1)
    ) {
      continue;
    }

    const directions: [AssetSymbol, AssetSymbol][] = [
      [pool.token0, pool.token1],
      [pool.token1, pool.token0],
    ];
    for (const [assetIn, assetOut] of directions) {
      const priceIn = getUsdPrice(assetIn, prices);
      const priceOut = getUsdPrice(assetOut, prices);
      addEdge(edges, adjacency, {
        id: `dex_swap:${chain}:${protocol}:${assetIn}:${assetOut}`,
        kind: "dex_swap",
        from: `wallet:${chain}:${assetIn}`,
        to: `wallet:${chain}:${assetOut}`,
        venue: `${venueName} (${chain})`,
        protocol,
        label: `Swap ${assetIn} -> ${assetOut} on ${venueName} (${chain})`,
        assetIn,
        assetOut,
        isDynamic: true,
        estimatedSeconds: CHAIN_BLOCK_SECONDS[chain] * 2,
        chainId: chain,
        dexProtocol: protocol,
        referenceRate: formatDecimal(priceIn.div(priceOut), 12),
        fixedFee: estimateDexGasFixedFeeInAsset(chain, assetIn, prices),
        feeBps: pool.feeBps,
        estimatedDepthUsd: 1_500_000,
        source: "estimated",
        warnings: [],
        meta: { poolAddress: pool.address, stable: pool.stable },
      });
    }
  }
};

const addCustomTokenDexEdges = (
  chain: EvmChainId,
  customTokens: CustomTokenMetadata[],
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  prices: PriceMap
): void => {
  const hubTargets: AssetSymbol[] = ["ETH", "USDC", "USDT"];

  for (const custom of customTokens) {
    if (custom.chain !== chain) {
      continue;
    }
    const customNodeId = `wallet:${chain}:${custom.address}`;
    addNode(nodes, {
      id: customNodeId,
      venueKind: "wallet",
      venueId: chain,
      asset: custom.address,
      decimals: custom.decimals,
      address: custom.address,
      displaySymbol: custom.symbol,
    });

    const customUsd = custom.usdPrice ? toDecimal(custom.usdPrice) : ONE;

    for (const hub of hubTargets) {
      const hubToken = EVM_TOKENS[chain][hub];
      if (!hubToken) {
        continue;
      }
      const hubNodeId = `wallet:${chain}:${hub}`;
      addNode(nodes, {
        id: hubNodeId,
        venueKind: "wallet",
        venueId: chain,
        asset: hub,
        decimals: hubToken.decimals,
        address: hubToken.address,
        displaySymbol: hub,
      });

      const hubUsd = getUsdPrice(hub, prices);

      addEdge(edges, adjacency, {
        id: `dex_swap:${chain}:uniswap-v3:${hub}:${custom.address}`,
        kind: "dex_swap",
        from: hubNodeId,
        to: customNodeId,
        venue: `Uniswap v3 (${chain})`,
        protocol: "uniswap-v3",
        label: `Swap ${hub} -> ${custom.symbol} on Uniswap v3 (${chain})`,
        assetIn: hub,
        assetOut: custom.address,
        isDynamic: true,
        estimatedSeconds: CHAIN_BLOCK_SECONDS[chain] * 2,
        chainId: chain,
        dexProtocol: "uniswap-v3",
        referenceRate: formatDecimal(hubUsd.div(customUsd), 12),
        fixedFee: estimateDexGasFixedFeeInAsset(chain, hub, prices),
        feeBps: 30,
        estimatedDepthUsd: 200_000,
        source: "estimated",
        warnings: [],
        meta: { customToken: custom },
      });

      addEdge(edges, adjacency, {
        id: `dex_swap:${chain}:uniswap-v3:${custom.address}:${hub}`,
        kind: "dex_swap",
        from: customNodeId,
        to: hubNodeId,
        venue: `Uniswap v3 (${chain})`,
        protocol: "uniswap-v3",
        label: `Swap ${custom.symbol} -> ${hub} on Uniswap v3 (${chain})`,
        assetIn: custom.address,
        assetOut: hub,
        isDynamic: true,
        estimatedSeconds: CHAIN_BLOCK_SECONDS[chain] * 2,
        chainId: chain,
        dexProtocol: "uniswap-v3",
        referenceRate: formatDecimal(customUsd.div(hubUsd), 12),
        fixedFee: "0",
        feeBps: 30,
        estimatedDepthUsd: 200_000,
        source: "estimated",
        warnings: [],
        meta: { customToken: custom },
      });
    }
  }
};

const addDexEdges = (
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  input: BuildGraphInput,
  allowedAssets: Set<AssetSymbol>
): void => {
  for (const chain of EVM_CHAIN_IDS) {
    if (!input.filters.chains.has(chain)) {
      continue;
    }
    const chainProtocols = CHAIN_DEX_PROTOCOLS[chain].filter((proto) =>
      input.filters.dexes.has(proto)
    );
    if (chainProtocols.length === 0) {
      continue;
    }

    const curatedAssets = CHAIN_SUPPORTED_ASSETS[chain].filter((asset) =>
      allowedAssets.has(asset)
    );
    for (const asset of curatedAssets) {
      const tokenInfo = EVM_TOKENS[chain][asset];
      addNode(nodes, {
        id: `wallet:${chain}:${asset}`,
        venueKind: "wallet",
        venueId: chain,
        asset,
        decimals: tokenInfo?.decimals ?? getAssetDecimals(asset),
        address: tokenInfo?.address,
        displaySymbol: asset,
      });
    }

    for (const protocol of chainProtocols) {
      if (protocol === "uniswap-v3") {
        addUniV3CuratedEdges(
          chain,
          curatedAssets,
          edges,
          adjacency,
          input.prices
        );
      } else {
        addStaticReserveEdges(
          chain,
          protocol,
          allowedAssets,
          edges,
          adjacency,
          input.prices
        );
      }
    }

    if (chainProtocols.includes("uniswap-v3") && input.customTokens?.length) {
      addCustomTokenDexEdges(
        chain,
        input.customTokens,
        nodes,
        edges,
        adjacency,
        input.prices
      );
    }
  }
};

const addSingleBridgePair = (
  bridgeId: BridgeId,
  fromChain: EvmChainId,
  toChain: EvmChainId,
  asset: AssetSymbol,
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  prices: PriceMap
): void => {
  const fromToken = EVM_TOKENS[fromChain][asset];
  const toToken = EVM_TOKENS[toChain][asset];
  if (!fromToken || !toToken) {
    return;
  }

  const fromId = `wallet:${fromChain}:${asset}`;
  const toId = `wallet:${toChain}:${asset}`;
  addNode(nodes, {
    id: fromId,
    venueKind: "wallet",
    venueId: fromChain,
    asset,
    decimals: fromToken.decimals,
    address: fromToken.address,
  });
  addNode(nodes, {
    id: toId,
    venueKind: "wallet",
    venueId: toChain,
    asset,
    decimals: toToken.decimals,
    address: toToken.address,
  });

  const isL1Involved = fromChain === "ethereum" || toChain === "ethereum";
  if (bridgeId === "across") {
    addEdge(edges, adjacency, {
      id: `bridge:across:${fromChain}:${toChain}:${asset}`,
      kind: "bridge",
      from: fromId,
      to: toId,
      venue: "Across Protocol",
      protocol: "across",
      label: `Bridge ${asset} from ${fromChain} to ${toChain} via Across`,
      assetIn: asset,
      assetOut: asset,
      isDynamic: true,
      estimatedSeconds: isL1Involved ? 60 : 15,
      chainId: fromChain,
      toChainId: toChain,
      bridgeId: "across",
      referenceRate: "1",
      fixedFee: isL1Involved
        ? estimateDexGasFixedFeeInAsset(fromChain, asset, prices)
        : "0",
      feeBps: isL1Involved ? 12 : 6,
      estimatedDepthUsd: 1_000_000,
      source: "estimated",
      warnings: [],
    });
    return;
  }

  addEdge(edges, adjacency, {
    id: `bridge:cctp:${fromChain}:${toChain}:${asset}`,
    kind: "bridge",
    from: fromId,
    to: toId,
    venue: "Circle CCTP",
    protocol: "cctp",
    label: `Bridge ${asset} from ${fromChain} to ${toChain} via Circle CCTP`,
    assetIn: asset,
    assetOut: asset,
    isDynamic: true,
    estimatedSeconds: 900,
    chainId: fromChain,
    toChainId: toChain,
    bridgeId: "cctp",
    referenceRate: "1",
    fixedFee: estimateDexGasFixedFeeInAsset(fromChain, asset, prices),
    feeBps: 0,
    estimatedDepthUsd: 10_000_000,
    source: "estimated",
    warnings: [],
  });
};

const addBridgeEdges = (
  nodes: Map<string, GraphNode>,
  edges: Map<string, GraphEdge>,
  adjacency: Map<string, GraphEdge[]>,
  input: BuildGraphInput,
  allowedAssets: Set<AssetSymbol>
): void => {
  if (input.filters.bridges.size === 0) {
    return;
  }

  const activeEvmChains = EVM_CHAIN_IDS.filter((chain) =>
    input.filters.chains.has(chain)
  );

  for (const fromChain of activeEvmChains) {
    for (const toChain of activeEvmChains) {
      if (fromChain === toChain) {
        continue;
      }
      if (input.filters.bridges.has("across")) {
        for (const asset of ACROSS_SUPPORTED_ASSETS) {
          if (allowedAssets.has(asset)) {
            addSingleBridgePair(
              "across",
              fromChain,
              toChain,
              asset,
              nodes,
              edges,
              adjacency,
              input.prices
            );
          }
        }
      }
      if (input.filters.bridges.has("cctp")) {
        for (const asset of CCTP_SUPPORTED_ASSETS) {
          if (allowedAssets.has(asset)) {
            addSingleBridgePair(
              "cctp",
              fromChain,
              toChain,
              asset,
              nodes,
              edges,
              adjacency,
              input.prices
            );
          }
        }
      }
    }
  }
};

export const buildLiquidityGraph = (input: BuildGraphInput): LiquidityGraph => {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const adjacency = new Map<string, GraphEdge[]>();

  for (const endpoint of [input.fromNode, input.toNode]) {
    addNode(nodes, {
      id: endpoint.id,
      venueKind: endpoint.venueKind,
      venueId: endpoint.venueId,
      asset: endpoint.asset,
      decimals: isErc20Address(endpoint.asset)
        ? 18
        : getAssetDecimals(endpoint.asset),
      address: isErc20Address(endpoint.asset) ? endpoint.asset : undefined,
    });
  }

  const allowedAssets = getAllowedIntermediates(input.fromNode, input.toNode);

  addFiatEdges(nodes, edges, adjacency, input.filters);
  addCexEdges(nodes, edges, adjacency, input, allowedAssets);
  addDexEdges(nodes, edges, adjacency, input, allowedAssets);
  addBridgeEdges(nodes, edges, adjacency, input, allowedAssets);

  return { nodes, edges, adjacency };
};
