import { Decimal } from "decimal.js";

Decimal.set({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
});

const TRAILING_DECIMAL_ZEROS_REGEX = /\.?0+$/u;

export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);
export const BPS_DENOMINATOR = new Decimal(10_000);
export const HUNDRED = new Decimal(100);

export const toDecimal = (value: Decimal.Value): Decimal => new Decimal(value);

export const isPositive = (value: Decimal): boolean =>
  value.isFinite() && value.gt(ZERO);

export const clampZero = (value: Decimal): Decimal =>
  value.lt(ZERO) ? ZERO : value;

export const applyBpsFee = (amount: Decimal, bps: Decimal.Value): Decimal => {
  const feeRate = toDecimal(bps).div(BPS_DENOMINATOR);
  return amount.mul(ONE.minus(feeRate));
};

export const calcBpsFee = (amount: Decimal, bps: Decimal.Value): Decimal =>
  amount.mul(toDecimal(bps)).div(BPS_DENOMINATOR);

export const formatDecimal = (
  value: Decimal.Value,
  maxDecimals = 8
): string => {
  const dec = toDecimal(value);
  if (!dec.isFinite()) {
    return "0";
  }
  const fixed = dec.toFixed(maxDecimals);
  if (!fixed.includes(".")) {
    return fixed;
  }
  return fixed.replace(TRAILING_DECIMAL_ZEROS_REGEX, "") || "0";
};

export const formatAssetAmount = (
  value: Decimal.Value,
  asset: string
): string => {
  const upper = asset.toUpperCase();
  if (upper === "IRT") {
    return toDecimal(value)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toFixed(0);
  }
  if (
    upper === "USD" ||
    upper === "EUR" ||
    upper === "USDT" ||
    upper === "USDC"
  ) {
    return formatDecimal(value, 4);
  }
  return formatDecimal(value, 8);
};

export const computePriceImpactBps = (
  referenceRate: Decimal,
  effectiveRate: Decimal
): number => {
  if (!isPositive(referenceRate) || !isPositive(effectiveRate)) {
    return 0;
  }
  const diff = referenceRate.minus(effectiveRate).div(referenceRate);
  if (diff.lte(ZERO)) {
    return 0;
  }
  return Math.round(diff.mul(BPS_DENOMINATOR).toNumber());
};

export { Decimal } from "decimal.js";
