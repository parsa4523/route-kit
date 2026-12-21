import type { DegradedAdapterInfo, QuoteTelemetry } from "../types";

export class TelemetryTracker {
  private readonly startTime: number;
  private evaluatedPaths = 0;
  private lazyRounds = 0;
  private rpcCalls = 0;
  private multicallBatches = 0;
  private httpCalls = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private readonly degradedMap = new Map<string, DegradedAdapterInfo>();

  constructor() {
    this.startTime = Date.now();
  }

  addEvaluatedPaths(count: number): void {
    this.evaluatedPaths += count;
  }

  incrementLazyRound(): void {
    this.lazyRounds += 1;
  }

  recordRpcCall(count = 1): void {
    this.rpcCalls += count;
  }

  recordMulticallBatch(count = 1): void {
    this.multicallBatches += count;
  }

  recordHttpCall(count = 1): void {
    this.httpCalls += count;
  }

  recordCacheHit(count = 1): void {
    this.cacheHits += count;
  }

  recordCacheMiss(count = 1): void {
    this.cacheMisses += count;
  }

  recordDegraded(adapter: string, reason: string, usedFallback: boolean): void {
    this.degradedMap.set(adapter, { adapter, reason, usedFallback });
  }

  snapshot(): QuoteTelemetry {
    return {
      evaluatedPaths: this.evaluatedPaths,
      lazyRounds: this.lazyRounds,
      rpcCalls: this.rpcCalls,
      multicallBatches: this.multicallBatches,
      httpCalls: this.httpCalls,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      durationMs: Math.max(0, Date.now() - this.startTime),
      degradedAdapters: [...this.degradedMap.values()],
    };
  }
}
