import type { TelemetryTracker } from "../engine/telemetry";
import type { AdapterHealthStatus, CacheStore } from "../types";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export interface AdapterRuntime {
  cache: CacheStore;
  fetchFn: FetchLike;
  telemetry?: TelemetryTracker;
  timeoutMs: number;
}

const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 60_000;

export class CircuitBreaker {
  private readonly adapter: string;
  private readonly kind: AdapterHealthStatus["kind"];
  private failures = 0;
  private openUntil = 0;
  private lastError?: string;
  private lastSuccessAt?: number;

  constructor(adapter: string, kind: AdapterHealthStatus["kind"]) {
    this.adapter = adapter;
    this.kind = kind;
  }

  isOpen(): boolean {
    if (this.openUntil === 0) {
      return false;
    }
    if (Date.now() >= this.openUntil) {
      // Half-open: allow probe
      this.openUntil = 0;
      this.failures = Math.max(0, FAILURE_THRESHOLD - 1);
      return false;
    }
    return true;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openUntil = 0;
    this.lastError = undefined;
    this.lastSuccessAt = Date.now();
  }

  recordFailure(err: unknown): string {
    const message = err instanceof Error ? err.message : String(err);
    this.failures += 1;
    this.lastError = message;
    if (this.failures >= FAILURE_THRESHOLD) {
      this.openUntil = Date.now() + COOLDOWN_MS;
    }
    return message;
  }

  status(): AdapterHealthStatus {
    const open = this.isOpen();
    let state: AdapterHealthStatus["status"] = "healthy";
    if (open) {
      state = "open";
    } else if (this.failures > 0) {
      state = "degraded";
    }

    return {
      adapter: this.adapter,
      kind: this.kind,
      status: state,
      failures: this.failures,
      lastError: this.lastError,
      lastSuccessAt: this.lastSuccessAt
        ? new Date(this.lastSuccessAt).toISOString()
        : undefined,
      circuitOpenUntil:
        open && this.openUntil > 0
          ? new Date(this.openUntil).toISOString()
          : undefined,
    };
  }
}

export const fetchTextWithTimeout = async (
  url: string,
  runtime: AdapterRuntime,
  headers?: Record<string, string>
): Promise<string> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, runtime.timeoutMs);

  try {
    runtime.telemetry?.recordHttpCall(1);
    const response = await runtime.fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json, text/html;q=0.9",
        "User-Agent": "route-kit/1.0 (+https://github.com/route-kit)",
        ...headers,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(
        `HTTP ${response.status} ${response.statusText} for ${url}`
      );
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
};

export const fetchJsonWithTimeout = async (
  url: string,
  runtime: AdapterRuntime,
  headers?: Record<string, string>
): Promise<unknown> => {
  const text = await fetchTextWithTimeout(url, runtime, {
    Accept: "application/json",
    ...headers,
  });
  return JSON.parse(text) as unknown;
};

export const getCachedOrFetch = async <T>(
  cacheKey: string,
  ttlSeconds: number,
  runtime: AdapterRuntime,
  loader: () => Promise<T>
): Promise<T> => {
  const cached = await runtime.cache.get<T>(cacheKey);
  if (cached !== null) {
    runtime.telemetry?.recordCacheHit(1);
    return cached;
  }
  runtime.telemetry?.recordCacheMiss(1);
  const fresh = await loader();
  await runtime.cache.set(cacheKey, fresh, ttlSeconds);
  return fresh;
};
