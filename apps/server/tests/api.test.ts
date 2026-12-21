import { describe, expect, it } from "bun:test";

import { createRouteEngine } from "@route-kit/core";

import { createServerApp } from "../src/app";

const createTestApp = () => {
  const engine = createRouteEngine({
    // Offline deterministic mock that falls back gracefully to snapshots
    fetchFn: () => Promise.reject(new Error("offline test mode")),
  });
  return createServerApp({
    engine,
    fallbackCorsOrigin: "http://localhost:3001",
    enableLogger: false,
  });
};

describe("Hono API endpoints", () => {
  it("serves GET /api/health with no-store header and adapter statuses", async () => {
    const app = createTestApp();
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = (await res.json()) as {
      status: string;
      adapters: { adapter: string; status: string }[];
    };
    expect(["ok", "degraded"]).toContain(body.status);
    expect(body.adapters.length).toBeGreaterThanOrEqual(5);
  });

  it("serves GET /api/meta with cache header and presets", async () => {
    const app = createTestApp();
    const res = await app.request("/api/meta");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");

    const body = (await res.json()) as {
      exchanges: unknown[];
      chains: unknown[];
      presets: unknown[];
    };
    expect(body.exchanges.length).toBe(4);
    expect(body.chains.length).toBe(7);
    expect(body.presets.length).toBe(4);
  });

  it("returns structured 400 on invalid GET /api/quote parameters", async () => {
    const app = createTestApp();
    const res = await app.request(
      "/api/quote?from=invalid&to=bank:IRT&amount=-5"
    );
    expect(res.status).toBe(400);

    const body = (await res.json()) as {
      error: string;
      issues: { path: string; message: string }[];
    };
    expect(body.error).toBe("VALIDATION_ERROR");
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it("computes routes on GET /api/quote with edge cache headers and filters", async () => {
    const app = createTestApp();
    const res = await app.request(
      "/api/quote?from=bank:IRT&to=wallet:tron:USDT&amount=50000000&mode=exact-in&exchanges=wallex,bitpin"
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("max-age=15");

    const body = (await res.json()) as {
      routes: { rank: number; amountOut: string; steps: unknown[] }[];
      telemetry: { evaluatedPaths: number };
    };
    expect(body.routes.length).toBeGreaterThanOrEqual(1);
    expect(body.telemetry.evaluatedPaths).toBeGreaterThan(0);
  });
});
