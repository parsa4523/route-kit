import { z } from "zod";

import {
  ALL_BRIDGE_IDS,
  ALL_CHAIN_IDS,
  ALL_DEX_IDS,
  ALL_EXCHANGE_IDS,
  EVM_CHAIN_IDS,
  isChainId,
  isErc20Address,
  isExchangeId,
} from "./types";

const POSITIVE_DECIMAL_REGEX = /^(?:0|[1-9]\d*)(?:\.\d+)?$/u;

export const exchangeIdSchema = z.enum(ALL_EXCHANGE_IDS);
export const chainIdSchema = z.enum(ALL_CHAIN_IDS);
export const evmChainIdSchema = z.enum(EVM_CHAIN_IDS);
export const dexProtocolIdSchema = z.enum(ALL_DEX_IDS);
export const bridgeIdSchema = z.enum(ALL_BRIDGE_IDS);
export const quoteModeSchema = z.enum(["exact-in", "exact-out"]);
export const rankBySchema = z.enum(["cheapest", "fastest", "balanced"]);
export const orderTypeSchema = z.enum(["taker", "maker"]);

export const parsedNodeIdSchema = z.string().refine(
  (value) => {
    const parts = value.split(":");
    if (parts[0] === "bank" && parts.length === 2) {
      return ["IRT", "USD", "EUR"].includes((parts[1] ?? "").toUpperCase());
    }
    if (parts[0] === "cex" && parts.length === 3) {
      return isExchangeId(parts[1] ?? "") && (parts[2]?.length ?? 0) >= 2;
    }
    if (parts[0] === "wallet" && parts.length === 3) {
      const chain = parts[1] ?? "";
      const asset = parts[2] ?? "";
      if (!isChainId(chain)) {
        return false;
      }
      return isErc20Address(asset) || /^[A-Za-z0-9]{2,12}$/u.test(asset);
    }
    return false;
  },
  {
    message:
      'Invalid node ID. Expected "bank:<IRT|USD|EUR>", "cex:<exchange>:<ASSET>", or "wallet:<chain>:<ASSET|0x...>"',
  }
);

export const positiveDecimalSchema = z
  .string()
  .trim()
  .refine(
    (value) => POSITIVE_DECIMAL_REGEX.test(value) && Number(value) > 0,
    "Amount must be a positive decimal number"
  );

export const routeFiltersSchema = z
  .object({
    includeExchanges: z.array(exchangeIdSchema).optional(),
    excludeExchanges: z.array(exchangeIdSchema).optional(),
    includeChains: z.array(chainIdSchema).optional(),
    excludeChains: z.array(chainIdSchema).optional(),
    includeDexes: z.array(dexProtocolIdSchema).optional(),
    excludeDexes: z.array(dexProtocolIdSchema).optional(),
    includeBridges: z.array(bridgeIdSchema).optional(),
    excludeBridges: z.array(bridgeIdSchema).optional(),
    defiOnly: z.boolean().optional(),
  })
  .optional();

export const exchangeFeeTierSchema = z.object({
  makerBps: z.number().min(0).max(500).optional(),
  takerBps: z.number().min(0).max(500).optional(),
});

export const quoteRequestSchema = z
  .object({
    from: parsedNodeIdSchema,
    to: parsedNodeIdSchema,
    amount: positiveDecimalSchema,
    mode: quoteModeSchema.default("exact-in"),
    rankBy: rankBySchema.default("cheapest"),
    orderType: orderTypeSchema.default("taker"),
    maxRoutes: z.number().int().min(1).max(10).default(4),
    maxHops: z.number().int().min(1).max(7).default(5),
    filters: routeFiltersSchema,
    includeApprovalGas: z.boolean().default(false),
    userFeeTiers: z
      .partialRecord(exchangeIdSchema, exchangeFeeTierSchema)
      .optional(),
    customRpcs: z.partialRecord(evmChainIdSchema, z.string().url()).optional(),
  })
  .refine((req) => req.from !== req.to, {
    message: "Source and destination nodes must be different",
    path: ["to"],
  });

export interface ParsedNode {
  id: string;
  venueKind: "bank" | "cex" | "wallet";
  venueId: string;
  asset: string;
  isCustomErc20: boolean;
}

export const normalizeNodeId = (raw: string): ParsedNode => {
  const trimmed = raw.trim();
  const parts = trimmed.split(":");
  if (parts[0] === "bank" && parts.length === 2) {
    const asset = (parts[1] ?? "").toUpperCase();
    return {
      id: `bank:${asset}`,
      venueKind: "bank",
      venueId: "bank",
      asset,
      isCustomErc20: false,
    };
  }
  if (parts[0] === "cex" && parts.length === 3) {
    const venueId = (parts[1] ?? "").toLowerCase();
    const asset = (parts[2] ?? "").toUpperCase();
    return {
      id: `cex:${venueId}:${asset}`,
      venueKind: "cex",
      venueId,
      asset,
      isCustomErc20: false,
    };
  }
  if (parts[0] === "wallet" && parts.length === 3) {
    const venueId = (parts[1] ?? "").toLowerCase();
    const rawAsset = parts[2] ?? "";
    const isCustom = isErc20Address(rawAsset);
    const asset = isCustom ? rawAsset : rawAsset.toUpperCase();
    return {
      id: `wallet:${venueId}:${asset}`,
      venueKind: "wallet",
      venueId,
      asset,
      isCustomErc20: isCustom,
    };
  }
  throw new Error(`Invalid node ID: ${raw}`);
};
