import { createRouteEngine, quoteRequestSchema } from "@route-kit/core";
import type {
  BridgeId,
  ChainId,
  DexProtocolId,
  EvmChainId,
  ExchangeFeeTier,
  ExchangeId,
  QuoteRequest,
  RouteEngine,
} from "@route-kit/core";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import type { z } from "zod";

import { CloudflareCacheStore } from "./cloudflare-cache";

export interface ServerBindings {
  CORS_ORIGIN?: string;
  NODE_ENV?: string;
}

export interface ServerAppOptions {
  engine?: RouteEngine;
  fallbackCorsOrigin?: string;
  enableLogger?: boolean;
}

const parseCsvList = (raw: string | undefined): string[] | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return [];
  }
  return trimmed
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const parseBooleanParam = (raw: string | undefined): boolean | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === "true" || raw === "1") {
    return true;
  }
  if (raw === "false" || raw === "0") {
    return false;
  }
  return undefined;
};

const parseJsonParam = <T>(raw: string | undefined): T | undefined => {
  if (!raw) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
};

const buildQuoteRequestFromQuery = (
  query: Record<string, string | undefined>
): Record<string, unknown> => {
  const includeExchanges = parseCsvList(query.exchanges) as
    | ExchangeId[]
    | undefined;
  const excludeExchanges = parseCsvList(query.excludeExchanges) as
    | ExchangeId[]
    | undefined;
  const includeChains = parseCsvList(query.chains) as ChainId[] | undefined;
  const excludeChains = parseCsvList(query.excludeChains) as
    | ChainId[]
    | undefined;
  const includeDexes = parseCsvList(query.dexes) as DexProtocolId[] | undefined;
  const excludeDexes = parseCsvList(query.excludeDexes) as
    | DexProtocolId[]
    | undefined;
  const includeBridges = parseCsvList(query.bridges) as BridgeId[] | undefined;
  const excludeBridges = parseCsvList(query.excludeBridges) as
    | BridgeId[]
    | undefined;
  const defiOnly = parseBooleanParam(query.defiOnly);

  const hasFilters =
    includeExchanges !== undefined ||
    excludeExchanges !== undefined ||
    includeChains !== undefined ||
    excludeChains !== undefined ||
    includeDexes !== undefined ||
    excludeDexes !== undefined ||
    includeBridges !== undefined ||
    excludeBridges !== undefined ||
    defiOnly !== undefined;

  return {
    from: query.from,
    to: query.to,
    amount: query.amount,
    mode: query.mode ?? "exact-in",
    rankBy: query.rankBy ?? "cheapest",
    orderType: query.orderType ?? "taker",
    maxRoutes: query.maxRoutes ? Number(query.maxRoutes) : undefined,
    maxHops: query.maxHops ? Number(query.maxHops) : undefined,
    includeApprovalGas: parseBooleanParam(query.includeApprovalGas) ?? false,
    userFeeTiers: parseJsonParam<Partial<Record<ExchangeId, ExchangeFeeTier>>>(
      query.feeTiers
    ),
    customRpcs: parseJsonParam<Partial<Record<EvmChainId, string>>>(query.rpcs),
    filters: hasFilters
      ? {
          includeExchanges,
          excludeExchanges,
          includeChains,
          excludeChains,
          includeDexes,
          excludeDexes,
          includeBridges,
          excludeBridges,
          defiOnly,
        }
      : undefined,
  };
};

const formatZodIssues = (error: z.ZodError) =>
  error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));

export const createServerApp = (options: ServerAppOptions = {}) => {
  const engine =
    options.engine ??
    createRouteEngine({
      cache: new CloudflareCacheStore(),
    });
  const fallbackCorsOrigin = options.fallbackCorsOrigin ?? "*";

  const baseApp = new Hono<{ Bindings: ServerBindings }>();

  if (options.enableLogger !== false) {
    baseApp.use(logger());
  }

  baseApp.use("/*", async (c, next) => {
    const rawOrigin = c.env?.CORS_ORIGIN || fallbackCorsOrigin;
    const allowedOrigins = rawOrigin
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const corsMiddleware = cors({
      origin: (origin) => {
        if (allowedOrigins.includes("*")) {
          return "*";
        }
        if (origin && allowedOrigins.includes(origin)) {
          return origin;
        }
        return allowedOrigins[0] ?? "*";
      },
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type"],
    });
    return await corsMiddleware(c, next);
  });

  const routes = baseApp
    .get("/", (c) =>
      c.json({
        name: "route-kit",
        version: "1.0.0",
        status: "ok",
        endpoints: ["/api/health", "/api/meta", "/api/quote"],
      })
    )
    .get("/api/health", (c) => {
      c.header("Cache-Control", "no-store");
      const adapters = engine.getHealth();
      const anyDegraded = adapters.some((a) => a.status !== "healthy");
      return c.json({
        status: anyDegraded ? "degraded" : "ok",
        timestamp: new Date().toISOString(),
        adapters,
      });
    })
    .get("/api/meta", (c) => {
      c.header("Cache-Control", "public, max-age=300");
      return c.json(engine.getMeta());
    })
    .get("/api/quote", async (c) => {
      const rawQuery = c.req.query();
      const candidate = buildQuoteRequestFromQuery(rawQuery);
      const parsed = quoteRequestSchema.safeParse(candidate);

      if (!parsed.success) {
        c.header("Cache-Control", "no-store");
        return c.json(
          {
            error: "VALIDATION_ERROR",
            message: "Invalid quote query parameters",
            issues: formatZodIssues(parsed.error),
          },
          400
        );
      }

      try {
        const result = await engine.quote(parsed.data as QuoteRequest);
        c.header(
          "Cache-Control",
          "public, max-age=15, stale-while-revalidate=30"
        );
        return c.json(result, 200);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Quote failed";
        c.header("Cache-Control", "no-store");
        return c.json(
          {
            error: "QUOTE_ERROR",
            message,
          },
          500
        );
      }
    })
    .post("/api/quote", async (c) => {
      let body: unknown;
      try {
        body = await c.req.json<unknown>();
      } catch {
        return c.json(
          {
            error: "INVALID_JSON",
            message: "Request body must be valid JSON",
          },
          400
        );
      }

      const parsed = quoteRequestSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          {
            error: "VALIDATION_ERROR",
            message: "Invalid quote request body",
            issues: formatZodIssues(parsed.error),
          },
          400
        );
      }

      try {
        const result = await engine.quote(parsed.data as QuoteRequest);
        c.header("Cache-Control", "no-store");
        return c.json(result, 200);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Quote failed";
        return c.json(
          {
            error: "QUOTE_ERROR",
            message,
          },
          500
        );
      }
    });

  return routes;
};

export type AppType = ReturnType<typeof createServerApp>;
