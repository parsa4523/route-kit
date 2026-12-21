import type { OrderType, OrderbookLevel, OrderbookSnapshot } from "../types";
import {
  BPS_DENOMINATOR,
  Decimal,
  ONE,
  ZERO,
  formatDecimal,
  isPositive,
  toDecimal,
} from "./decimal";

export class InsufficientLiquidityError extends Error {
  readonly code = "INSUFFICIENT_LIQUIDITY";
  readonly pair: string;
  readonly requested: string;
  readonly available: string;

  constructor(pair: string, requested: string, available: string) {
    super(
      `INSUFFICIENT_LIQUIDITY on ${pair}: requested ${requested}, available ${available}`
    );
    this.name = "InsufficientLiquidityError";
    this.pair = pair;
    this.requested = requested;
    this.available = available;
  }
}

export interface OrderbookWalkInput {
  book: OrderbookSnapshot;
  /** "buy" spends quoteAsset to receive baseAsset; "sell" spends baseAsset to receive quoteAsset */
  side: "buy" | "sell";
  amount: string;
  mode: "exact-in" | "exact-out";
  feeBps: number;
  orderType?: OrderType;
}

export interface OrderbookWalkResult {
  amountIn: string;
  amountOut: string;
  grossAmountOut: string;
  feeAmount: string;
  feeAsset: string;
  vwapPrice: string;
  midPrice: string;
  effectiveRate: string;
  priceImpactBps: number;
  levelsConsumed: number;
  warnings: string[];
}

interface ParsedLevel {
  price: Decimal;
  quantity: Decimal;
}

const parseAndSortLevels = (
  levels: OrderbookLevel[],
  ascending: boolean
): ParsedLevel[] => {
  const parsed: ParsedLevel[] = [];
  for (const level of levels) {
    const price = toDecimal(level.price);
    const quantity = toDecimal(level.quantity);
    if (isPositive(price) && isPositive(quantity)) {
      parsed.push({ price, quantity });
    }
  }
  parsed.sort((a, b) => {
    const cmp = a.price.cmp(b.price);
    return ascending ? cmp : -cmp;
  });
  return parsed;
};

const computeMidPrice = (bids: ParsedLevel[], asks: ParsedLevel[]): Decimal => {
  const bestBid = bids[0]?.price;
  const bestAsk = asks[0]?.price;
  if (bestBid && bestAsk) {
    return bestBid.plus(bestAsk).div(2);
  }
  if (bestAsk) {
    return bestAsk;
  }
  if (bestBid) {
    return bestBid;
  }
  return ZERO;
};

const quoteMakerOrder = (
  input: OrderbookWalkInput,
  bids: ParsedLevel[],
  asks: ParsedLevel[],
  midPrice: Decimal
): OrderbookWalkResult => {
  const amount = toDecimal(input.amount);
  const feeRate = toDecimal(input.feeBps).div(BPS_DENOMINATOR);
  const netFactor = ONE.minus(feeRate);
  const bestAsk = asks[0]?.price;
  const bestBid = bids[0]?.price;

  // Maker buys rest at best bid (or best ask if bid missing); maker sells rest at best ask (or best bid if ask missing)
  const execPrice =
    input.side === "buy" ? (bestBid ?? bestAsk) : (bestAsk ?? bestBid);

  if (!execPrice || !isPositive(execPrice)) {
    throw new InsufficientLiquidityError(input.book.pair, input.amount, "0");
  }

  let amountIn: Decimal;
  let grossOut: Decimal;
  let amountOut: Decimal;
  let feeAmount: Decimal;

  if (input.side === "buy") {
    if (input.mode === "exact-in") {
      amountIn = amount;
      grossOut = amountIn.div(execPrice);
      feeAmount = grossOut.mul(feeRate);
      amountOut = grossOut.minus(feeAmount);
    } else {
      amountOut = amount;
      grossOut = amountOut.div(netFactor);
      feeAmount = grossOut.minus(amountOut);
      amountIn = grossOut.mul(execPrice);
    }
  } else if (input.mode === "exact-in") {
    amountIn = amount;
    grossOut = amountIn.mul(execPrice);
    feeAmount = grossOut.mul(feeRate);
    amountOut = grossOut.minus(feeAmount);
  } else {
    amountOut = amount;
    grossOut = amountOut.div(netFactor);
    feeAmount = grossOut.minus(amountOut);
    amountIn = grossOut.div(execPrice);
  }

  const feeAsset = input.side === "buy" ? input.book.base : input.book.quote;
  const effectiveRate = isPositive(amountIn) ? amountOut.div(amountIn) : ZERO;

  return {
    amountIn: formatDecimal(amountIn, 12),
    amountOut: formatDecimal(amountOut, 12),
    grossAmountOut: formatDecimal(grossOut, 12),
    feeAmount: formatDecimal(feeAmount, 12),
    feeAsset,
    vwapPrice: formatDecimal(execPrice, 12),
    midPrice: formatDecimal(midPrice, 12),
    effectiveRate: formatDecimal(effectiveRate, 12),
    priceImpactBps: 0,
    levelsConsumed: 1,
    warnings: [
      "Maker limit order: quoted at top-of-book; fill latency is not guaranteed.",
    ],
  };
};

const walkBuyExactIn = (
  asks: ParsedLevel[],
  quoteBudget: Decimal,
  pair: string
): { baseFilled: Decimal; quoteSpent: Decimal; levelsConsumed: number } => {
  let remainingQuote = quoteBudget;
  let baseFilled = ZERO;
  let levelsConsumed = 0;

  for (const level of asks) {
    if (remainingQuote.lte(ZERO)) {
      break;
    }
    const levelQuoteCost = level.price.mul(level.quantity);
    levelsConsumed += 1;

    if (remainingQuote.gte(levelQuoteCost)) {
      baseFilled = baseFilled.plus(level.quantity);
      remainingQuote = remainingQuote.minus(levelQuoteCost);
    } else {
      const partialBase = remainingQuote.div(level.price);
      baseFilled = baseFilled.plus(partialBase);
      remainingQuote = ZERO;
    }
  }

  if (remainingQuote.gt(new Decimal("1e-12"))) {
    const filledQuote = quoteBudget.minus(remainingQuote);
    throw new InsufficientLiquidityError(
      pair,
      formatDecimal(quoteBudget, 8),
      formatDecimal(filledQuote, 8)
    );
  }

  return { baseFilled, quoteSpent: quoteBudget, levelsConsumed };
};

const walkBuyExactOut = (
  asks: ParsedLevel[],
  grossBaseNeeded: Decimal,
  pair: string
): { baseFilled: Decimal; quoteSpent: Decimal; levelsConsumed: number } => {
  let remainingBase = grossBaseNeeded;
  let quoteSpent = ZERO;
  let levelsConsumed = 0;

  for (const level of asks) {
    if (remainingBase.lte(ZERO)) {
      break;
    }
    levelsConsumed += 1;

    if (remainingBase.gte(level.quantity)) {
      quoteSpent = quoteSpent.plus(level.price.mul(level.quantity));
      remainingBase = remainingBase.minus(level.quantity);
    } else {
      quoteSpent = quoteSpent.plus(level.price.mul(remainingBase));
      remainingBase = ZERO;
    }
  }

  if (remainingBase.gt(new Decimal("1e-12"))) {
    const filledBase = grossBaseNeeded.minus(remainingBase);
    throw new InsufficientLiquidityError(
      pair,
      formatDecimal(grossBaseNeeded, 8),
      formatDecimal(filledBase, 8)
    );
  }

  return { baseFilled: grossBaseNeeded, quoteSpent, levelsConsumed };
};

const walkSellExactIn = (
  bids: ParsedLevel[],
  baseToSell: Decimal,
  pair: string
): { baseSold: Decimal; quoteReceived: Decimal; levelsConsumed: number } => {
  let remainingBase = baseToSell;
  let quoteReceived = ZERO;
  let levelsConsumed = 0;

  for (const level of bids) {
    if (remainingBase.lte(ZERO)) {
      break;
    }
    levelsConsumed += 1;

    if (remainingBase.gte(level.quantity)) {
      quoteReceived = quoteReceived.plus(level.price.mul(level.quantity));
      remainingBase = remainingBase.minus(level.quantity);
    } else {
      quoteReceived = quoteReceived.plus(level.price.mul(remainingBase));
      remainingBase = ZERO;
    }
  }

  if (remainingBase.gt(new Decimal("1e-12"))) {
    const soldBase = baseToSell.minus(remainingBase);
    throw new InsufficientLiquidityError(
      pair,
      formatDecimal(baseToSell, 8),
      formatDecimal(soldBase, 8)
    );
  }

  return { baseSold: baseToSell, quoteReceived, levelsConsumed };
};

const walkSellExactOut = (
  bids: ParsedLevel[],
  grossQuoteNeeded: Decimal,
  pair: string
): { baseSold: Decimal; quoteReceived: Decimal; levelsConsumed: number } => {
  let remainingQuote = grossQuoteNeeded;
  let baseSold = ZERO;
  let levelsConsumed = 0;

  for (const level of bids) {
    if (remainingQuote.lte(ZERO)) {
      break;
    }
    const levelQuoteValue = level.price.mul(level.quantity);
    levelsConsumed += 1;

    if (remainingQuote.gte(levelQuoteValue)) {
      baseSold = baseSold.plus(level.quantity);
      remainingQuote = remainingQuote.minus(levelQuoteValue);
    } else {
      const partialBase = remainingQuote.div(level.price);
      baseSold = baseSold.plus(partialBase);
      remainingQuote = ZERO;
    }
  }

  if (remainingQuote.gt(new Decimal("1e-12"))) {
    const receivedQuote = grossQuoteNeeded.minus(remainingQuote);
    throw new InsufficientLiquidityError(
      pair,
      formatDecimal(grossQuoteNeeded, 8),
      formatDecimal(receivedQuote, 8)
    );
  }

  return {
    baseSold,
    quoteReceived: grossQuoteNeeded,
    levelsConsumed,
  };
};

export const walkOrderbook = (
  input: OrderbookWalkInput
): OrderbookWalkResult => {
  const amount = toDecimal(input.amount);
  if (!isPositive(amount)) {
    throw new Error("Orderbook walk amount must be positive");
  }

  const bids = parseAndSortLevels(input.book.bids, false);
  const asks = parseAndSortLevels(input.book.asks, true);
  const midPrice = computeMidPrice(bids, asks);

  if (input.orderType === "maker") {
    return quoteMakerOrder(input, bids, asks, midPrice);
  }

  const feeRate = toDecimal(input.feeBps).div(BPS_DENOMINATOR);
  const netFactor = ONE.minus(feeRate);
  if (!isPositive(netFactor)) {
    throw new Error(`Invalid feeBps: ${input.feeBps}`);
  }

  let amountIn: Decimal;
  let grossOut: Decimal;
  let amountOut: Decimal;
  let feeAmount: Decimal;
  let vwapPrice: Decimal;
  let levelsConsumed: number;
  let priceImpactBps = 0;

  if (input.side === "buy") {
    const fill =
      input.mode === "exact-in"
        ? walkBuyExactIn(asks, amount, input.book.pair)
        : walkBuyExactOut(asks, amount.div(netFactor), input.book.pair);
    const { baseFilled, quoteSpent, levelsConsumed: consumed } = fill;
    amountIn = quoteSpent;
    grossOut = baseFilled;
    amountOut = input.mode === "exact-in" ? grossOut.mul(netFactor) : amount;
    feeAmount = grossOut.minus(amountOut);
    vwapPrice = amountIn.div(grossOut);
    levelsConsumed = consumed;
    if (isPositive(midPrice) && vwapPrice.gt(midPrice)) {
      priceImpactBps = Math.round(
        vwapPrice.minus(midPrice).div(midPrice).mul(BPS_DENOMINATOR).toNumber()
      );
    }
  } else {
    const fill =
      input.mode === "exact-in"
        ? walkSellExactIn(bids, amount, input.book.pair)
        : walkSellExactOut(bids, amount.div(netFactor), input.book.pair);
    const { baseSold, quoteReceived, levelsConsumed: consumed } = fill;
    amountIn = baseSold;
    grossOut = quoteReceived;
    amountOut = input.mode === "exact-in" ? grossOut.mul(netFactor) : amount;
    feeAmount = grossOut.minus(amountOut);
    vwapPrice = grossOut.div(amountIn);
    levelsConsumed = consumed;
    if (isPositive(midPrice) && midPrice.gt(vwapPrice)) {
      priceImpactBps = Math.round(
        midPrice.minus(vwapPrice).div(midPrice).mul(BPS_DENOMINATOR).toNumber()
      );
    }
  }

  const feeAsset = input.side === "buy" ? input.book.base : input.book.quote;
  const effectiveRate = isPositive(amountIn) ? amountOut.div(amountIn) : ZERO;

  return {
    amountIn: formatDecimal(amountIn, 12),
    amountOut: formatDecimal(amountOut, 12),
    grossAmountOut: formatDecimal(grossOut, 12),
    feeAmount: formatDecimal(feeAmount, 12),
    feeAsset,
    vwapPrice: formatDecimal(vwapPrice, 12),
    midPrice: formatDecimal(midPrice, 12),
    effectiveRate: formatDecimal(effectiveRate, 12),
    priceImpactBps,
    levelsConsumed,
    warnings: [],
  };
};
