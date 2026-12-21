import type {
  BridgeId,
  ChainId,
  DexProtocolId,
  EvmChainId,
  OrderType,
  QuoteMode,
  QuoteRequest,
  RankBy,
  RouteFilters,
  ExchangeId,
} from "@route-kit/core";
import { isEvmChain } from "@route-kit/core";

export interface CliQuoteOptions {
  mode?: string;
  rank?: string;
  orderType?: string;
  exchanges?: string;
  excludeExchanges?: string;
  chains?: string;
  excludeChains?: string;
  dexes?: string;
  bridges?: string;
  defiOnly?: boolean;
  maxRoutes?: string;
  maxHops?: string;
  rpc?: string[];
  json?: boolean;
  approvalGas?: boolean;
}

const splitList = (value: string | undefined): string[] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    return [];
  }
  return trimmed
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
};

export const parseRpcFlags = (
  flags: string[] | undefined
): Partial<Record<EvmChainId, string>> | undefined => {
  if (!flags || flags.length === 0) {
    return undefined;
  }
  const map: Partial<Record<EvmChainId, string>> = {};
  for (const entry of flags) {
    const eqIdx = entry.indexOf("=");
    if (eqIdx <= 0) {
      throw new Error(`Invalid --rpc format "${entry}". Expected chain=url`);
    }
    const chain = entry.slice(0, eqIdx).trim().toLowerCase();
    const url = entry.slice(eqIdx + 1).trim();
    if (!isEvmChain(chain)) {
      throw new Error(`Unsupported EVM chain in --rpc: ${chain}`);
    }
    map[chain] = url;
  }
  return map;
};

export const buildQuoteRequestFromCli = (
  amount: string,
  from: string,
  to: string,
  options: CliQuoteOptions
): QuoteRequest => {
  const filters: RouteFilters = {};
  let hasFilters = false;

  const exchanges = splitList(options.exchanges);
  if (exchanges !== undefined) {
    filters.includeExchanges = exchanges as ExchangeId[];
    hasFilters = true;
  }
  const excludeExchanges = splitList(options.excludeExchanges);
  if (excludeExchanges !== undefined) {
    filters.excludeExchanges = excludeExchanges as ExchangeId[];
    hasFilters = true;
  }
  const chains = splitList(options.chains);
  if (chains !== undefined) {
    filters.includeChains = chains as ChainId[];
    hasFilters = true;
  }
  const excludeChains = splitList(options.excludeChains);
  if (excludeChains !== undefined) {
    filters.excludeChains = excludeChains as ChainId[];
    hasFilters = true;
  }
  const dexes = splitList(options.dexes);
  if (dexes !== undefined) {
    filters.includeDexes = dexes as DexProtocolId[];
    hasFilters = true;
  }
  const bridges = splitList(options.bridges);
  if (bridges !== undefined) {
    filters.includeBridges = bridges as BridgeId[];
    hasFilters = true;
  }
  if (options.defiOnly) {
    filters.defiOnly = true;
    hasFilters = true;
  }

  return {
    from,
    to,
    amount,
    mode: (options.mode ?? "exact-in") as QuoteMode,
    rankBy: (options.rank ?? "cheapest") as RankBy,
    orderType: (options.orderType ?? "taker") as OrderType,
    maxRoutes: options.maxRoutes ? Number(options.maxRoutes) : 4,
    maxHops: options.maxHops ? Number(options.maxHops) : 5,
    includeApprovalGas: Boolean(options.approvalGas),
    customRpcs: parseRpcFlags(options.rpc),
    filters: hasFilters ? filters : undefined,
  };
};
