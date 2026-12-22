import { createRouteEngine, quoteRequestSchema } from "@route-kit/core";
import type {
  AdapterHealthStatus,
  FetchLike,
  QuoteRequest,
  QuoteResponse,
  RouteEngine,
  RouteKitMeta,
} from "@route-kit/core";

import { ENV } from "@/env";

const TRAILING_SLASH_REGEX = /\/$/u;

/** Hosts that send no usable browser CORS headers and must go through the proxy. */
const PROXIED_HOSTS: ReadonlySet<string> = new Set([
  "api.wallex.ir",
  "pingi.co",
]);

/** Bitpin's market list alone is ~3 MB, so allow more than the 3.5s server default. */
const BROWSER_TIMEOUT_MS = 8000;
const PROXY_PROBE_TIMEOUT_MS = 2000;
const PROXY_RETRY_AFTER_MS = 60_000;
const DEFAULT_MAX_ROUTES = 4;
const DEFAULT_MAX_HOPS = 5;

const getProxyUrl = (): string | undefined => {
  try {
    const raw = ENV.VITE_PROXY_URL;
    return raw ? raw.replace(TRAILING_SLASH_REGEX, "") : undefined;
  } catch {
    // Fallback when running static preview without varlock env
    return undefined;
  }
};

const toUrlString = (input: string | URL): string =>
  typeof input === "string" ? input : input.toString();

const stripForbiddenHeaders = (init?: RequestInit): RequestInit | undefined => {
  if (!init?.headers) {
    return init;
  }
  // `User-Agent` is ignored by Chromium but triggers a CORS preflight in Firefox.
  const headers = new Headers(init.headers);
  headers.delete("User-Agent");
  return { ...init, headers };
};

interface ProxyProbe {
  checkedAt: number;
  reachable: Promise<boolean>;
  result?: boolean;
}

const runProxyProbe = async (
  proxyUrl: string,
  probe: ProxyProbe
): Promise<boolean> => {
  let reachable = false;
  try {
    const res = await fetch(`${proxyUrl}/`, {
      signal: AbortSignal.timeout(PROXY_PROBE_TIMEOUT_MS),
    });
    reachable = res.ok;
  } catch {
    reachable = false;
  }
  probe.result = reachable;
  return reachable;
};

/**
 * Probes the proxy once so an undeployed or unreachable Worker costs one short
 * timeout instead of one per Wallex/Pingi request. A failed probe is retried later.
 */
const createProxyReachabilityCheck = (proxyUrl: string) => {
  let current: ProxyProbe | undefined;

  return (): Promise<boolean> => {
    const now = Date.now();
    const isStaleFailure =
      current?.result === false &&
      now - current.checkedAt > PROXY_RETRY_AFTER_MS;

    if (!current || isStaleFailure) {
      const probe: ProxyProbe = {
        checkedAt: now,
        reachable: Promise.resolve(false),
      };
      probe.reachable = runProxyProbe(proxyUrl, probe);
      current = probe;
    }
    return current.reachable;
  };
};

const createBrowserFetch = (proxyUrl: string | undefined): FetchLike => {
  const isProxyReachable = proxyUrl
    ? createProxyReachabilityCheck(proxyUrl)
    : undefined;

  return async (input, init) => {
    const url = toUrlString(input);
    const safeInit = stripForbiddenHeaders(init);
    const { hostname } = new URL(url);

    if (!PROXIED_HOSTS.has(hostname)) {
      return await fetch(url, safeInit);
    }

    // Skip requests that are guaranteed to fail; adapters degrade to snapshots.
    if (!proxyUrl || !isProxyReachable) {
      throw new Error(
        `${hostname} needs the CORS proxy (VITE_PROXY_URL not set)`
      );
    }
    if (!(await isProxyReachable())) {
      throw new Error(`${hostname} needs the CORS proxy, which is unreachable`);
    }
    return await fetch(`${proxyUrl}/?url=${encodeURIComponent(url)}`, safeInit);
  };
};

let engineInstance: RouteEngine | undefined;

const getEngine = (): RouteEngine => {
  engineInstance ??= createRouteEngine({
    fetchFn: createBrowserFetch(getProxyUrl()),
    timeoutMs: BROWSER_TIMEOUT_MS,
  });
  return engineInstance;
};

export interface HealthResponse {
  status: "ok" | "degraded";
  timestamp: string;
  adapters: AdapterHealthStatus[];
}

export const fetchMeta = (): Promise<RouteKitMeta> =>
  Promise.resolve(getEngine().getMeta());

export const fetchHealth = (): Promise<HealthResponse> => {
  const adapters = getEngine().getHealth();
  const anyDegraded = adapters.some((adapter) => adapter.status !== "healthy");
  return Promise.resolve({
    status: anyDegraded ? "degraded" : "ok",
    timestamp: new Date().toISOString(),
    adapters,
  });
};

export const fetchQuote = async (
  request: QuoteRequest
): Promise<QuoteResponse> => {
  const parsed = quoteRequestSchema.safeParse({
    ...request,
    rankBy: request.rankBy ?? "cheapest",
    orderType: request.orderType ?? "taker",
    maxRoutes: request.maxRoutes ?? DEFAULT_MAX_ROUTES,
    maxHops: request.maxHops ?? DEFAULT_MAX_HOPS,
    includeApprovalGas: request.includeApprovalGas ?? false,
  });

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid quote request");
  }

  return await getEngine().quote(parsed.data as QuoteRequest);
};
