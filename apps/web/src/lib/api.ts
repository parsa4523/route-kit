import type {
  AdapterHealthStatus,
  QuoteRequest,
  QuoteResponse,
  RouteFilters,
  RouteKitMeta,
} from "@route-kit/core";
import { hc } from "hono/client";
import type { AppType } from "server/app";

import { ENV } from "@/env";

const TRAILING_SLASH_REGEX = /\/$/u;

const getServerUrl = (): string => {
  try {
    if (ENV.VITE_SERVER_URL) {
      return ENV.VITE_SERVER_URL.replace(TRAILING_SLASH_REGEX, "");
    }
  } catch {
    // Fallback when running static preview without varlock env
  }
  return "http://localhost:3000";
};

export const apiClient = hc<AppType>(getServerUrl());

export interface HealthResponse {
  status: "ok" | "degraded";
  timestamp: string;
  adapters: AdapterHealthStatus[];
}

export const fetchMeta = async (): Promise<RouteKitMeta> => {
  const res = await apiClient.api.meta.$get();
  if (!res.ok) {
    throw new Error(`Failed to load metadata (${res.status})`);
  }
  return (await res.json()) as RouteKitMeta;
};

export const fetchHealth = async (): Promise<HealthResponse> => {
  const res = await apiClient.api.health.$get();
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  return (await res.json()) as HealthResponse;
};

const applyFilterQueryParams = (
  query: Record<string, string>,
  filters: RouteFilters | undefined
): void => {
  if (!filters) {
    return;
  }
  if (filters.defiOnly) {
    query.defiOnly = "true";
  }
  if (filters.includeExchanges !== undefined) {
    query.exchanges = filters.includeExchanges.join(",");
  }
  if (filters.excludeExchanges?.length) {
    query.excludeExchanges = filters.excludeExchanges.join(",");
  }
  if (filters.includeChains !== undefined) {
    query.chains = filters.includeChains.join(",");
  }
  if (filters.excludeChains?.length) {
    query.excludeChains = filters.excludeChains.join(",");
  }
  if (filters.includeDexes !== undefined) {
    query.dexes = filters.includeDexes.join(",");
  }
  if (filters.includeBridges !== undefined) {
    query.bridges = filters.includeBridges.join(",");
  }
};

const buildQuoteQuery = (request: QuoteRequest): Record<string, string> => {
  const query: Record<string, string> = {
    from: request.from,
    to: request.to,
    amount: request.amount,
    mode: request.mode,
    rankBy: request.rankBy ?? "cheapest",
    orderType: request.orderType ?? "taker",
    maxRoutes: String(request.maxRoutes ?? 4),
    maxHops: String(request.maxHops ?? 5),
    includeApprovalGas: request.includeApprovalGas ? "true" : "false",
  };

  applyFilterQueryParams(query, request.filters);

  if (request.userFeeTiers && Object.keys(request.userFeeTiers).length > 0) {
    query.feeTiers = JSON.stringify(request.userFeeTiers);
  }
  if (request.customRpcs && Object.keys(request.customRpcs).length > 0) {
    query.rpcs = JSON.stringify(request.customRpcs);
  }

  return query;
};

export const fetchQuote = async (
  request: QuoteRequest
): Promise<QuoteResponse> => {
  const query = buildQuoteQuery(request);
  const res = await apiClient.api.quote.$get({ query });
  const payload = (await res.json()) as
    | QuoteResponse
    | { error?: string; message?: string; issues?: { message: string }[] };

  if (!res.ok) {
    const errPayload = payload as {
      message?: string;
      issues?: { message: string }[];
    };
    const detail = errPayload.issues?.[0]?.message ?? errPayload.message;
    throw new Error(detail ?? `Quote failed (${res.status})`);
  }

  return payload as QuoteResponse;
};
