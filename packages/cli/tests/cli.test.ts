import { describe, expect, it } from "bun:test";

import { createRouteEngine } from "@route-kit/core";

import { formatQuoteResponse } from "../src/format";
import { buildQuoteRequestFromCli, parseRpcFlags } from "../src/parse";

describe("CLI flag parser and formatter", () => {
  it("parses quote flags including filters and repeatable --rpc", () => {
    const req = buildQuoteRequestFromCli(
      "50000000",
      "bank:IRT",
      "wallet:base:ETH",
      {
        mode: "exact-in",
        rank: "fastest",
        exchanges: "wallex,bitpin",
        chains: "base,arbitrum",
        approvalGas: true,
        rpc: ["base=https://mainnet.base.org"],
      }
    );

    expect(req.amount).toBe("50000000");
    expect(req.rankBy).toBe("fastest");
    expect(req.includeApprovalGas).toBe(true);
    expect(req.filters?.includeExchanges).toEqual(["wallex", "bitpin"]);
    expect(req.filters?.includeChains).toEqual(["base", "arbitrum"]);
    expect(req.customRpcs?.base).toBe("https://mainnet.base.org");
  });

  it("rejects malformed --rpc flags", () => {
    expect(() => parseRpcFlags(["invalidformat"])).toThrow();
    expect(() => parseRpcFlags(["tron=https://rpc.tron.org"])).toThrow();
  });

  it("formats ASCII route waterfall and telemetry strip", async () => {
    const engine = createRouteEngine({
      fetchFn: () => Promise.reject(new Error("offline test")),
    });
    const res = await engine.quote({
      from: "bank:IRT",
      to: "wallet:tron:USDT",
      amount: "50000000",
      mode: "exact-in",
      filters: { includeExchanges: ["wallex"] },
    });

    const formatted = formatQuoteResponse(res);
    expect(formatted).toContain("bank:IRT -> wallet:tron:USDT");
    expect(formatted).toContain("LazySP rounds");
    expect(formatted).toContain("Multicall3");
  });
});
