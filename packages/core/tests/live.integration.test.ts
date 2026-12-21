import { describe, expect, it } from "bun:test";

import { createRouteEngine } from "../src/index";

const isLiveEnabled = (): boolean => process.env.LIVE_TESTS === "1";

describe("Opt-in live integration tests (LIVE_TESTS=1)", () => {
  it("quotes live Kraken + Across + public EVM RPC when LIVE_TESTS=1", async () => {
    if (!isLiveEnabled()) {
      expect(true).toBe(true);
      return;
    }

    const engine = createRouteEngine({ timeoutMs: 10_000 });
    const res = await engine.quote({
      from: "wallet:arbitrum:USDC",
      to: "wallet:base:ETH",
      amount: "500",
      mode: "exact-in",
      filters: {
        defiOnly: true,
      },
    });

    expect(res.routes.length).toBeGreaterThan(0);
    expect(res.telemetry.multicallBatches).toBeGreaterThanOrEqual(1);
  });
});
