import { describe, expect, it } from "bun:test";

import { InsufficientLiquidityError, walkOrderbook } from "../src/index";
import type { OrderbookSnapshot } from "../src/index";

const sampleBook: OrderbookSnapshot = {
  pair: "USDT_IRT",
  base: "USDT",
  quote: "IRT",
  asks: [
    { price: "85000", quantity: "100" },
    { price: "85500", quantity: "200" },
    { price: "87000", quantity: "500" },
  ],
  bids: [
    { price: "84800", quantity: "150" },
    { price: "84400", quantity: "250" },
    { price: "83500", quantity: "400" },
  ],
  timestamp: Date.now(),
  source: "live",
};

describe("L2 Orderbook VWAP Walker", () => {
  it("walks multiple ask levels accurately for exact-in buy", () => {
    // 100 USDT @ 85,000 = 8,500,000 IRT; remaining 8,550,000 IRT buys 100 USDT @ 85,500
    // Total gross = 200 USDT, fee 30 bps = 0.6 USDT -> net = 199.4 USDT
    const res = walkOrderbook({
      book: sampleBook,
      side: "buy",
      amount: "17050000",
      mode: "exact-in",
      feeBps: 30,
      orderType: "taker",
    });

    expect(Number(res.grossAmountOut)).toBeCloseTo(200, 6);
    expect(Number(res.amountOut)).toBeCloseTo(199.4, 6);
    expect(Number(res.vwapPrice)).toBeCloseTo(85_250, 4);
    expect(res.levelsConsumed).toBe(2);
    expect(res.priceImpactBps).toBeGreaterThan(0);
    expect(res.feeAsset).toBe("USDT");
  });

  it("walks multiple bid levels accurately for exact-in sell", () => {
    // Sell 250 USDT: 150 @ 84,800 (12,720,000) + 100 @ 84,400 (8,440,000) = 21,160,000 gross
    // 20 bps fee = 42,320 -> net = 21,117,680
    const res = walkOrderbook({
      book: sampleBook,
      side: "sell",
      amount: "250",
      mode: "exact-in",
      feeBps: 20,
      orderType: "taker",
    });

    expect(Number(res.grossAmountOut)).toBeCloseTo(21_160_000, 2);
    expect(Number(res.amountOut)).toBeCloseTo(21_117_680, 2);
    expect(res.levelsConsumed).toBe(2);
    expect(res.feeAsset).toBe("IRT");
  });

  it("computes exact inverse quote for exact-out buy and sell", () => {
    const exactIn = walkOrderbook({
      book: sampleBook,
      side: "buy",
      amount: "17050000",
      mode: "exact-in",
      feeBps: 30,
    });

    const exactOut = walkOrderbook({
      book: sampleBook,
      side: "buy",
      amount: exactIn.amountOut,
      mode: "exact-out",
      feeBps: 30,
    });

    expect(Number(exactOut.amountIn)).toBeCloseTo(17_050_000, 1);
    expect(Number(exactOut.amountOut)).toBeCloseTo(
      Number(exactIn.amountOut),
      6
    );

    const sellIn = walkOrderbook({
      book: sampleBook,
      side: "sell",
      amount: "250",
      mode: "exact-in",
      feeBps: 20,
    });
    const sellOut = walkOrderbook({
      book: sampleBook,
      side: "sell",
      amount: sellIn.amountOut,
      mode: "exact-out",
      feeBps: 20,
    });
    expect(Number(sellOut.amountIn)).toBeCloseTo(250, 6);
  });

  it("throws InsufficientLiquidityError when orderbook depth is exhausted", () => {
    expect(() =>
      walkOrderbook({
        book: sampleBook,
        side: "buy",
        amount: "999999999",
        mode: "exact-in",
        feeBps: 30,
      })
    ).toThrow(InsufficientLiquidityError);

    expect(() =>
      walkOrderbook({
        book: sampleBook,
        side: "sell",
        amount: "5000",
        mode: "exact-in",
        feeBps: 30,
      })
    ).toThrow(InsufficientLiquidityError);
  });

  it("quotes maker orders at top-of-book with zero slippage and limit warning", () => {
    const res = walkOrderbook({
      book: sampleBook,
      side: "buy",
      amount: "8480000",
      mode: "exact-in",
      feeBps: 15,
      orderType: "maker",
    });

    expect(Number(res.vwapPrice)).toBeCloseTo(84_800, 4);
    expect(res.priceImpactBps).toBe(0);
    expect(res.levelsConsumed).toBe(1);
    expect(res.warnings.length).toBeGreaterThan(0);
  });
});
