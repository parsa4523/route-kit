import type { ExchangeId, FiatCurrency } from "../types";

export interface FiatRailRule {
  currency: FiatCurrency;
  exchange: ExchangeId;
  direction: "deposit" | "withdraw";
  railName: string;
  feeBps: number;
  fixedFee: string;
  minFeeFloor: string;
  maxFeeCap: string;
  minAmount: string;
  estimatedSeconds: number;
  notes?: string;
}

/**
 * Versioned static fiat rail schedules (v1.0).
 *
 * IRT (Toman):
 * - Shetab deposit: 0.02% (2 bps), min 120 IRT, capped at 4,000 IRT (Shaparak ceiling).
 * - Paya/Satna withdrawal: 0.04% (4 bps), min 500 IRT, capped at 5,000 IRT per transfer cycle (~30–180 min).
 *
 * USD / EUR (Kraken):
 * - USD ACH / FedWire deposit: free ($0) on ACH (~30 min settlement estimate), $4 wire withdrawal (~1h).
 * - EUR SEPA Instant deposit: free (€0), SEPA withdrawal €1 (~10 min).
 */
export const FIAT_RAIL_RULES: readonly FiatRailRule[] = [
  // Wallex IRT
  {
    currency: "IRT",
    exchange: "wallex",
    direction: "deposit",
    railName: "Shetab Gateway",
    feeBps: 2,
    fixedFee: "0",
    minFeeFloor: "120",
    maxFeeCap: "4000",
    minAmount: "100000",
    estimatedSeconds: 60,
  },
  {
    currency: "IRT",
    exchange: "wallex",
    direction: "withdraw",
    railName: "Paya / Satna",
    feeBps: 4,
    fixedFee: "0",
    minFeeFloor: "500",
    maxFeeCap: "5000",
    minAmount: "100000",
    estimatedSeconds: 3600,
  },
  // Bitpin IRT
  {
    currency: "IRT",
    exchange: "bitpin",
    direction: "deposit",
    railName: "Shetab Gateway",
    feeBps: 2,
    fixedFee: "0",
    minFeeFloor: "120",
    maxFeeCap: "4000",
    minAmount: "100000",
    estimatedSeconds: 60,
  },
  {
    currency: "IRT",
    exchange: "bitpin",
    direction: "withdraw",
    railName: "Paya / Satna",
    feeBps: 4,
    fixedFee: "0",
    minFeeFloor: "500",
    maxFeeCap: "5000",
    minAmount: "100000",
    estimatedSeconds: 3600,
  },
  // Pingi IRT
  {
    currency: "IRT",
    exchange: "pingi",
    direction: "deposit",
    railName: "Shetab Gateway",
    feeBps: 2,
    fixedFee: "0",
    minFeeFloor: "120",
    maxFeeCap: "4000",
    minAmount: "100000",
    estimatedSeconds: 60,
  },
  {
    currency: "IRT",
    exchange: "pingi",
    direction: "withdraw",
    railName: "Paya / Satna",
    feeBps: 4,
    fixedFee: "0",
    minFeeFloor: "500",
    maxFeeCap: "5000",
    minAmount: "100000",
    estimatedSeconds: 3600,
  },
  // Kraken USD
  {
    currency: "USD",
    exchange: "kraken",
    direction: "deposit",
    railName: "ACH / Plaid",
    feeBps: 0,
    fixedFee: "0",
    minFeeFloor: "0",
    maxFeeCap: "0",
    minAmount: "10",
    estimatedSeconds: 1800,
  },
  {
    currency: "USD",
    exchange: "kraken",
    direction: "withdraw",
    railName: "FedWire / ACH",
    feeBps: 0,
    fixedFee: "4",
    minFeeFloor: "4",
    maxFeeCap: "4",
    minAmount: "20",
    estimatedSeconds: 3600,
  },
  // Kraken EUR
  {
    currency: "EUR",
    exchange: "kraken",
    direction: "deposit",
    railName: "SEPA Instant",
    feeBps: 0,
    fixedFee: "0",
    minFeeFloor: "0",
    maxFeeCap: "0",
    minAmount: "10",
    estimatedSeconds: 300,
  },
  {
    currency: "EUR",
    exchange: "kraken",
    direction: "withdraw",
    railName: "SEPA Instant",
    feeBps: 0,
    fixedFee: "1",
    minFeeFloor: "1",
    maxFeeCap: "1",
    minAmount: "10",
    estimatedSeconds: 600,
  },
] as const;
