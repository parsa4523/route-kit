import { describe, expect, it } from "bun:test";

import {
  getConstantProductAmountIn,
  getConstantProductAmountOut,
  getStablePoolAmountIn,
  getStablePoolAmountOut,
} from "../src/index";

describe("AMM bigint math (Uniswap v2 & Aerodrome)", () => {
  it("matches Uniswap v2 reference vector for constant-product exact-in", () => {
    // 1000 USDC (6 dec) -> WETH (18 dec) with reserves 3,000,000 USDC and 1,000 ETH, 30 bps fee
    const amountIn = 1000n * 10n ** 6n;
    const reserveIn = 3_000_000n * 10n ** 6n;
    const reserveOut = 1000n * 10n ** 18n;

    const out = getConstantProductAmountOut(
      amountIn,
      reserveIn,
      reserveOut,
      30n
    );
    // Exact manual formula: (1000e6 * 9970 * 1000e18) / (3000000e6 * 10000 + 1000e6 * 9970)
    const expected =
      (amountIn * 9970n * reserveOut) /
      (reserveIn * 10_000n + amountIn * 9970n);
    expect(out).toBe(expected);
    // Roughly 0.3322 ETH
    expect(out).toBeGreaterThan(332_000_000_000_000_000n);
    expect(out).toBeLessThan(333_000_000_000_000_000n);
  });

  it("inverts constant-product exact-out cleanly", () => {
    const reserveIn = 5_000_000n * 10n ** 6n;
    const reserveOut = 2000n * 10n ** 18n;
    const targetOut = 1n * 10n ** 18n;

    const requiredIn = getConstantProductAmountIn(
      targetOut,
      reserveIn,
      reserveOut,
      30n
    );
    const verifiedOut = getConstantProductAmountOut(
      requiredIn,
      reserveIn,
      reserveOut,
      30n
    );
    expect(verifiedOut).toBeGreaterThanOrEqual(targetOut);
    // One wei less should produce less than targetOut (or equal due to rounding)
    const oneLess = getConstantProductAmountOut(
      requiredIn - 1n,
      reserveIn,
      reserveOut,
      30n
    );
    expect(oneLess).toBeLessThanOrEqual(targetOut);
  });

  it("computes Aerodrome / Solidly stable curve with tight near-1:1 slippage", () => {
    // Balanced 10M USDC (6 dec) / 10M USDT (6 dec) pool, swapping 10,000 USDC with 4 bps fee
    const reserve0 = 10_000_000n * 10n ** 6n;
    const reserve1 = 10_000_000n * 10n ** 6n;
    const amountIn = 10_000n * 10n ** 6n;

    const out = getStablePoolAmountOut(amountIn, reserve0, reserve1, 6, 6, 4n);
    // 4 bps fee on 10,000 is 4 USDC -> expect ~9,995.99+ USDT (much tighter than x*y=k which loses ~10 USDT)
    expect(out).toBeGreaterThan(9995n * 10n ** 6n);
    expect(out).toBeLessThan(9_996_500_000n);

    const constantProductOut = getConstantProductAmountOut(
      amountIn,
      reserve0,
      reserve1,
      4n
    );
    expect(out).toBeGreaterThan(constantProductOut);
  });

  it("handles unequal decimals (6 vs 18) and exact-out on Solidly stable curve", () => {
    const reserveUsdc = 5_000_000n * 10n ** 6n;
    const reserveDai = 5_000_000n * 10n ** 18n;
    const targetDai = 1000n * 10n ** 18n;

    const requiredUsdc = getStablePoolAmountIn(
      targetDai,
      reserveUsdc,
      reserveDai,
      6,
      18,
      4n
    );
    const verifiedDai = getStablePoolAmountOut(
      requiredUsdc,
      reserveUsdc,
      reserveDai,
      6,
      18,
      4n
    );

    expect(verifiedDai).toBeGreaterThanOrEqual(targetDai);
    // Expect ~1000.4 USDC
    expect(requiredUsdc).toBeGreaterThan(1_000_300_000n);
    expect(requiredUsdc).toBeLessThan(1_001_000_000n);
  });
});
