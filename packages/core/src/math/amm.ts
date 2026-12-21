const BPS_BASE = 10_000n;
const ONE_E18 = 10n ** 18n;

/**
 * Uniswap v2 / Aerodrome volatile constant-product (x * y = k) exact-in quote.
 */
export const getConstantProductAmountOut = (
  amountIn: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
  feeBps = 30n
): bigint => {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) {
    return 0n;
  }
  const feeFactor = BPS_BASE - feeBps;
  const amountInWithFee = amountIn * feeFactor;
  const numerator = amountInWithFee * reserveOut;
  const denominator = reserveIn * BPS_BASE + amountInWithFee;
  return numerator / denominator;
};

/**
 * Uniswap v2 / Aerodrome volatile constant-product (x * y = k) exact-out quote.
 */
export const getConstantProductAmountIn = (
  amountOut: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
  feeBps = 30n
): bigint => {
  if (
    amountOut <= 0n ||
    reserveIn <= 0n ||
    reserveOut <= 0n ||
    amountOut >= reserveOut
  ) {
    return 0n;
  }
  const feeFactor = BPS_BASE - feeBps;
  const numerator = reserveIn * amountOut * BPS_BASE;
  const denominator = (reserveOut - amountOut) * feeFactor;
  return numerator / denominator + 1n;
};

/**
 * Solidly / Aerodrome stable invariant: f(x, y) = (x^3 * y + y^3 * x) / 1e54
 * All inputs x, y are scaled to 1e18.
 */
const stableF = (x0: bigint, y: bigint): bigint => {
  const a = (x0 * y) / ONE_E18;
  const b = (x0 * x0) / ONE_E18 + (y * y) / ONE_E18;
  return (a * b) / ONE_E18;
};

/**
 * Derivative df/dy = 3 * x0 * y^2 + x0^3 (scaled to 1e18).
 */
const stableD = (x0: bigint, y: bigint): bigint =>
  (3n * x0 * ((y * y) / ONE_E18)) / ONE_E18 +
  (((x0 * x0) / ONE_E18) * x0) / ONE_E18;

/**
 * Newton-Raphson solver for Solidly / Aerodrome stable curve y given x0 and k.
 * Matches Velodrome / Aerodrome Pool._get_y().
 */
const solveStableY = (x0: bigint, xy: bigint, yInit: bigint): bigint => {
  let y = yInit;
  for (let i = 0; i < 255; i += 1) {
    const yPrev = y;
    const k = stableF(x0, y);
    if (k < xy) {
      let dy = ((xy - k) * ONE_E18) / stableD(x0, y);
      if (dy === 0n) {
        if (k === xy) {
          return y;
        }
        if (stableF(x0, y + 1n) > xy) {
          return y + 1n;
        }
        dy = 1n;
      }
      y += dy;
    } else {
      let dy = ((k - xy) * ONE_E18) / stableD(x0, y);
      if (dy === 0n) {
        if (k === xy || stableF(x0, y - 1n) < xy) {
          return y;
        }
        dy = 1n;
      }
      y -= dy;
    }
    if (y > yPrev) {
      if (y - yPrev <= 1n) {
        return y;
      }
    } else if (yPrev - y <= 1n) {
      return y;
    }
  }
  return y;
};

const pow10 = (decimals: number): bigint => 10n ** BigInt(decimals);

/**
 * Aerodrome / Solidly stable pool (x^3*y + y^3*x = k) exact-in quote.
 */
export const getStablePoolAmountOut = (
  amountIn: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
  decimalsIn: number,
  decimalsOut: number,
  feeBps = 4n
): bigint => {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) {
    return 0n;
  }

  const amountInAfterFee = (amountIn * (BPS_BASE - feeBps)) / BPS_BASE;
  if (amountInAfterFee <= 0n) {
    return 0n;
  }

  const scaleIn = pow10(decimalsIn);
  const scaleOut = pow10(decimalsOut);

  const x = (reserveIn * ONE_E18) / scaleIn;
  const y = (reserveOut * ONE_E18) / scaleOut;
  const dx = (amountInAfterFee * ONE_E18) / scaleIn;

  const xy = stableF(x, y);
  const newY = solveStableY(x + dx, xy, y);
  if (newY >= y) {
    return 0n;
  }

  const dy = y - newY;
  return (dy * scaleOut) / ONE_E18;
};

/**
 * Aerodrome / Solidly stable pool exact-out quote via bracketed bigint binary search.
 */
export const getStablePoolAmountIn = (
  amountOut: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
  decimalsIn: number,
  decimalsOut: number,
  feeBps = 4n
): bigint => {
  if (
    amountOut <= 0n ||
    reserveIn <= 0n ||
    reserveOut <= 0n ||
    amountOut >= reserveOut
  ) {
    return 0n;
  }

  const scaleIn = pow10(decimalsIn);
  const scaleOut = pow10(decimalsOut);
  let low = 1n;
  let high = ((amountOut * scaleIn) / scaleOut) * 2n + 10n;

  for (let i = 0; i < 64; i += 1) {
    const out = getStablePoolAmountOut(
      high,
      reserveIn,
      reserveOut,
      decimalsIn,
      decimalsOut,
      feeBps
    );
    if (out >= amountOut) {
      break;
    }
    high *= 2n;
    if (high > reserveIn * 100n) {
      return 0n;
    }
  }

  for (let i = 0; i < 80 && low < high; i += 1) {
    const mid = (low + high) / 2n;
    const out = getStablePoolAmountOut(
      mid,
      reserveIn,
      reserveOut,
      decimalsIn,
      decimalsOut,
      feeBps
    );
    if (out >= amountOut) {
      high = mid;
    } else {
      low = mid + 1n;
    }
  }

  return high;
};
