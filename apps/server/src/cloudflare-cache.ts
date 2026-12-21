import { MemoryCacheStore } from "@route-kit/core";
import type { CacheStore } from "@route-kit/core";

interface CfCache {
  match: (request: Request | string) => Promise<Response | undefined>;
  put: (request: Request | string, response: Response) => Promise<void>;
}

interface CfCacheStorage {
  default?: CfCache;
}

const getDefaultEdgeCache = (): CfCache | null => {
  const globalCaches = (globalThis as { caches?: CfCacheStorage }).caches;
  return globalCaches?.default ?? null;
};

const toCacheUrl = (key: string): string =>
  `https://cache.route-kit.internal/${encodeURIComponent(key)}`;

/**
 * Dual-tier cache store:
 * - L1: fast bounded MemoryCacheStore (warm Worker isolates, Bun local dev, tests)
 * - L2: Cloudflare Workers free `caches.default` Edge Cache API ($0, unlimited reads/writes)
 */
export class CloudflareCacheStore implements CacheStore {
  private readonly memory: MemoryCacheStore;

  constructor(maxMemoryEntries = 1000) {
    this.memory = new MemoryCacheStore(maxMemoryEntries);
  }

  async get<T>(key: string): Promise<T | null> {
    const l1 = await this.memory.get<T>(key);
    if (l1 !== null) {
      return l1;
    }

    const edgeCache = getDefaultEdgeCache();
    if (!edgeCache) {
      return null;
    }

    try {
      const matched = await edgeCache.match(toCacheUrl(key));
      if (!matched) {
        return null;
      }
      const data = (await matched.json()) as T;
      // Warm L1 briefly so repeated reads in the same isolate are instant
      await this.memory.set(key, data, 5);
      return data;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.memory.set(key, value, ttlSeconds);

    const edgeCache = getDefaultEdgeCache();
    if (!edgeCache || ttlSeconds <= 0) {
      return;
    }

    try {
      const response = Response.json(value, {
        headers: {
          "Cache-Control": `public, max-age=${Math.floor(ttlSeconds)}`,
        },
      });
      await edgeCache.put(toCacheUrl(key), response);
    } catch {
      // Ignore edge cache write errors (e.g. local non-CF environment)
    }
  }
}
