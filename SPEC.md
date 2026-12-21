# `route-kit` — Technical Specification (v1.0)

> An open-source, multi-venue CeFi + DeFi transfer and fiat-to-wallet route optimizer powered by direct EVM smart-contract reads (`viem` + `Multicall3`), live CEX orderbook walking, and Lazy Shortest Path (`LazySP`) search—designed to run end-to-end on **$0/month** infrastructure.

---

## 1. Problem & Goals

Moving value from fiat to an on-chain wallet (or across exchanges and chains) hides five layers of cost:

1. Fiat deposit / withdrawal rail fees
2. CEX trading fees and **L2 orderbook slippage**
3. Fixed per-network CEX withdrawal fees and minimums
4. On-chain gas costs (including **L2 L1-data fees**)
5. On-chain DEX swap fees, AMM price impact, and bridge fees

### v1 Goals

- **Full bidirectional routing:** Bank ↔ CEX ↔ Wallet, CEX ↔ CEX, and Wallet ↔ Wallet.
- **Both query modes:**
  - **Exact-In:** "Spend `X`, maximize received at destination."
  - **Exact-Out:** "Receive exact `Y` at destination, minimize total spent."
- **Direct on-chain reads (no centralized DEX aggregator APIs):** Quote EVM pools and L2 gas directly from smart contracts via `viem` + `Multicall3` using keyless public RPCs with automatic `fallback()`.
- **Real regional + global CEX coverage:** Wallex, Bitpin, Pingi (`IRT` / crypto) + Kraken (`USD` / `EUR` / crypto) using keyless public APIs and live L2 orderbook walking.
- **Minimal RPC & API usage:** Use Depth-Limited Hub Pruning + Modified Dijkstra + Penalty-Based Top-$K$ + **Batched LazySP**, surfacing transparent call telemetry on every quote.
- **Isomorphic & $0-hostable:** Core engine runs in Browser, Node, Bun, and Cloudflare Workers with zero database and zero paid API keys.

### v1 Non-Goals

- Custody, wallet signing, or automated transaction execution (read-only quote & route planner).
- Always-on 24/7 blockchain indexers or WebSocket pool-state servers.
- Multi-CEX order splitting (splits double fixed withdrawal fees and manual user steps).
- Paid RPC plans, paid DEX aggregator keys, or managed databases.

---

## 2. Monorepo Structure

Built on the existing Bun + Turborepo scaffold:

```text
route-kit/
├── packages/
│   ├── core/        # @route-kit/core — isomorphic routing engine, adapters, viem/Multicall3 quoters (tsdown)
│   ├── cli/         # @route-kit/cli  — terminal CLI (commander + picocolors)
│   ├── ui/          # @route-kit/ui   — shared shadcn / Base UI + Tailwind v4 components
│   └── config/      # @route-kit/config — shared tsconfig presets
├── apps/
│   ├── server/      # Hono API + edge-cached CEX CORS proxy (Bun dev + Cloudflare Workers deploy)
│   └── web/         # Vite + React 19 + TanStack Router SPA (GitHub Pages / Cloudflare Pages deploy)
├── turbo.json
└── SPEC.md
```

### Runtime Boundary Rules

- `@route-kit/core` **must stay strictly isomorphic** (Web Standards `fetch`, `BigInt`, `Decimal`, `viem`, `zod`). Its `tsconfig.json` overrides `"types": []` so Bun/Node-only globals cannot leak into browser or Worker builds.
- `apps/server` runs locally via Bun (`bun run dev`) and exports a Web-Standards Hono `export default app` compatible with **Cloudflare Workers** (`c.env` bindings with local `varlock` fallback).

---

## 3. Domain Model & Graph Representation

### 3.1 Nodes

Every vertex in the liquidity graph represents an asset held at a specific venue:

```ts
export type VenueKind = "bank" | "cex" | "wallet";

export type ChainId =
  | "ethereum"
  | "arbitrum"
  | "base"
  | "optimism"
  | "tron"
  | "ton"
  | "solana";

export type EvmChainId = "ethereum" | "arbitrum" | "base" | "optimism";
export type ExchangeId = "wallex" | "bitpin" | "pingi" | "kraken";
export type AssetSymbol = string; // Normalized uppercase ("IRT", "USD", "EUR", "USDT", "USDC", "ETH", "WBTC", "ARB", "OP", "SOL", "TON", "TRX", ...) or checksummed ERC-20 address (`0x...`) on EVM chains

// Currency normalization: all Iranian exchanges standardize to Toman (`IRT`); Wallex `TMN` and Pingi Rial/Toman values normalize to `IRT` inside each adapter.

export interface GraphNode {
  id: string; // Canonical key, e.g. "bank:IRT", "cex:bitpin:USDT", "wallet:base:ETH"
  venueKind: VenueKind;
  venueId: string; // "bank" | ExchangeId | ChainId
  asset: AssetSymbol;
  decimals: number;
}
```

### 3.2 Edges

Each directed edge models one real-world action with a **monotonic transfer function** $y = f_e(x)$:

```ts
export type EdgeKind =
  | "fiat_deposit"
  | "fiat_withdraw"
  | "cex_trade"
  | "cex_withdraw"
  | "cex_deposit"
  | "dex_swap"
  | "bridge";

export interface FeeItem {
  kind:
    | "fiat_rail"
    | "trading"
    | "withdrawal"
    | "gas"
    | "l1_data_gas"
    | "dex_pool"
    | "bridge"
    | "slippage";
  label: string;
  amount: string; // Decimal string in `asset`
  asset: AssetSymbol;
  amountInSourceUnit?: string; // Normalized for easy comparison
  rateBps?: number;
}

export interface EdgeQuote {
  edgeId: string;
  amountIn: string;
  amountOut: string;
  effectiveRate: string; // amountOut / amountIn
  fees: FeeItem[];
  priceImpactBps: number;
  estimatedSeconds: number;
  source: "live" | "estimated" | "fallback";
  warnings: string[];
  meta?: Record<string, unknown>;
}
```

### 3.3 Precision & Math Policy

- **Never use JS `number` floats for balances, prices, or fees.**
- Use `decimal.js` (`Decimal`) for fiat amounts, CEX orderbook VWAP walking, bps fees, and cross-asset comparisons.
- Use native `bigint` (`viem` `parseUnits` / `formatUnits`) for all EVM smart-contract calls and Uniswap v2/v3 math.

---

## 4. Routing Engine & Search Algorithms (`@route-kit/core`)

### 4.1 Query & Result Contracts

```ts
export type DexProtocolId = "uniswap-v3" | "uniswap-v2" | "aerodrome";
export type BridgeId = "across" | "cctp";

export interface RouteFilters {
  /** Allowlist of CEXs the user has accounts on (omitted = all supported exchanges). */
  includeExchanges?: ExchangeId[];
  excludeExchanges?: ExchangeId[];
  /** Allowlist/denylist of chains allowed as intermediate or transit hops. */
  includeChains?: ChainId[];
  excludeChains?: ChainId[];
  /** Allowlist/denylist of on-chain DEX protocols. */
  includeDexes?: DexProtocolId[];
  excludeDexes?: DexProtocolId[];
  /** Allowlist/denylist of cross-chain bridges (pass `[]` to disable bridges). */
  includeBridges?: BridgeId[];
  excludeBridges?: BridgeId[];
  /** Disable CEX hops completely for pure on-chain/DeFi routing. */
  defiOnly?: boolean;
}

export interface QuoteRequest {
  from: string; // Node ID, e.g. "bank:IRT", "wallet:base:ETH", or "wallet:base:0x..." (custom ERC-20)
  to: string; // Node ID, e.g. "wallet:base:ETH", "wallet:arbitrum:0x...", or "bank:IRT"
  amount: string; // Positive decimal string
  mode: "exact-in" | "exact-out";
  rankBy?: "cheapest" | "fastest" | "balanced"; // Default: "cheapest"
  orderType?: "taker" | "maker"; // Default: "taker" (L2 orderbook walk); "maker" uses top-of-book + maker bps
  maxRoutes?: number; // Default: 4
  maxHops?: number; // Default: 5
  filters?: RouteFilters;
  includeApprovalGas?: boolean; // Default: false (configurable for first-time token swaps)
  userFeeTiers?: Partial<
    Record<ExchangeId, { makerBps?: number; takerBps?: number }>
  >;
}

export interface RouteResult {
  id: string;
  rank: number;
  tags: Array<"cheapest" | "fastest" | "direct">;
  amountIn: string;
  amountOut: string;
  effectivePrice: string;
  totalFeePercent: string;
  totalEstimatedSeconds: number;
  steps: RouteStep[];
  confidence: "live" | "partial" | "estimated";
}

export interface QuoteTelemetry {
  evaluatedPaths: number;
  lazyRounds: number;
  rpcCalls: number;
  multicallBatches: number;
  httpCalls: number;
  cacheHits: number;
  cacheMisses: number;
  durationMs: number;
  degradedAdapters: Array<{
    adapter: string;
    reason: string;
    usedFallback: boolean;
  }>;
}
```

### 4.2 Three-Stage Algorithm Pipeline

#### Stage 1 — Depth-Limited Hub-Asset Pruning

To keep the search space tight (typically 15–60 valid candidate paths):

- Cap path length at `maxHops` (default 4–5).
- Restrict cross-venue / cross-chain intermediate hops to **Hub Assets** (`USDT`, `USDC`, `ETH`, `WBTC`) **plus** the query's `source.asset` and `target.asset` (allowing direct target-token withdrawals like `IRT → Bitpin ARB → Arbitrum ARB`).
- Filter out disabled withdrawal/deposit networks and apply `request.filters` (only keeping exchanges in `includeExchanges`, removing excluded exchanges/chains/DEXs/bridges, and skipping all CEX nodes when `defiOnly: true`) **before** search and **before** fetching live data—so unchecked exchanges never trigger unnecessary API calls.

#### Stage 2 — Modified Dijkstra + Penalty-Based Top-$K$

- Follows the **Lightning Network fee-routing model**: each edge propagates the exact remaining amount through a monotonic transfer function with fixed fee + proportional bps + size-aware slippage heuristic + settlement latency.
- Uses **optimistic lower bounds** (`estimate()`) for unquoted dynamic edges—requiring **0 live DEX RPC calls and 0 orderbook HTTP calls** in Stage 2: $$\hat{c}_e(x) = \text{FixedFee}_e + x \cdot \max\bigl(0,\; \text{FeeRate}_e + \widehat{\text{Slippage}}_e(x) - \epsilon\bigr)$$ where $\epsilon \approx 25\text{ bps}$ is a small spread slack so tiny live CEX/DEX price advantages aren't prematurely pruned.
- Generates $K$ **diverse** candidate routes via **Penalty-Based Iterative Dijkstra**: after finding route $i$, apply a soft multiplicative penalty (e.g., `1.08×` effective cost) to its primary venue/bridge edges before finding route $i+1$, ensuring the user compares genuinely different exchanges, chains, and bridges rather than 4 near-identical variations on one exchange.

#### Stage 3 — Batched LazySP (Lazy Shortest Path)

1. Collect all unquoted dynamic edges (`cex_trade`, `dex_swap`, `bridge`) across the current top-$K$ candidate paths.
2. **Deduplicate** shared edges (e.g., if 3 routes end with `Base USDC → ETH`, quote it once).
3. **Batch-execute** in parallel:
   - All EVM `dex_swap` + gas reads on the same chain → **1 `Multicall3` `eth_call`**.
   - Required CEX orderbooks → parallel cached HTTP calls.
   - Required bridge quotes → parallel cached HTTP calls.
4. Write exact live transfer quotes into the query's edge cache and re-run Top-$K$ ranking.
5. **Convergence check:** If every edge in the final Top-$K$ has a live quote and no unquoted candidate's optimistic bound beats the $K$-th verified route (or `round === maxRounds`, default `3`), terminate and return ranked results.
   - If live slippage on a thin orderbook/pool degrades a winner, LazySP automatically surfaces and live-quotes the runner-up on the next round.

### 4.3 Exact-Out Solver

For `mode: "exact-out"` (target output $Y^*$):

1. Estimate an initial input bracket $[x_{\text{low}}, x_{\text{high}}]$ using inverse reference prices and structural fees ($x_{\text{low}} = 0.95 \cdot x_0$, expanding $x_{\text{high}}$ exponentially until $f_{\text{path}}(x_{\text{high}}) \ge Y^*$).
2. Run **bracketed binary search** (converges in ~12–16 iterations to `< 0.01%` tolerance) using local orderbook/AMM state already fetched for the candidate edges (with one final live `Multicall3` verification on the converged EVM input amount).

---

## 5. Adapters Specification

All external adapters share a uniform plugin interface, validate responses with `zod`, respect `CacheStore`, and isolate failures so a broken or geo-blocked exchange degrades gracefully without crashing other routes.

### 5.1 CEX Adapters (Public Keyless APIs + L2 Orderbook Walking)

| Exchange | Base Currency / Focus | Markets & Tickers | L2 Orderbook (VWAP) | Networks & Withdrawal Fees |
| :-- | :-- | :-- | :-- | :-- |
| **Wallex** | `IRT` (TMN) & `USDT` | `GET api.wallex.ir/v1/markets` | `GET api.wallex.ir/v1/depth?symbol={PAIR}` | Cached config table + configurable user fee tier (`isZeroFee` respected) |
| **Bitpin** | `IRT` & `USDT` | `GET api.bitpin.ir/v1/mkt/markets/` | `GET api.bitpin.ir/api/v1/mth/orderbook/{PAIR}/` | `GET api.bitpin.ir/v1/mkt/currencies/` (live networks, `min_withdraw`, withdrawal fees) |
| **Pingi** | `IRT` & `USDT` | Public SSR JSON on `pingi.co/coins` | Market spread + fee tiers (`0.10%–0.35%`) | Public SSR JSON on `pingi.co/fee` (`networkFee`, `minimumWithdraw`, `depositActive`, `withdrawActive`) |
| **Kraken** | `USD`, `EUR`, crypto | `GET api.kraken.com/0/public/AssetPairs` & `Ticker` | `GET api.kraken.com/0/public/Depth?pair={PAIR}` | Public withdrawal fee & min schedule (static JSON + periodic refresh) |

**L2 Orderbook Walker (`packages/core/src/math/orderbook.ts`):**

- **Taker mode (default):** Walks asks (buy) or bids (sell) level-by-level in `Decimal` precision to compute exact VWAP fill price, exact output, mid-price impact in bps, and returns an explicit `INSUFFICIENT_LIQUIDITY` error if book depth is exhausted. Supports exact inverse walking for `exact-out`.
- **Maker mode (optional setting):** Quotes at top-of-book bid/ask using the exchange's maker fee tier (zero orderbook-walk slippage) and attaches an informational warning that limit-order fill latency is not guaranteed.

**Fiat Rails (Static Versioned Config):**

- `IRT`: Shetab / Paya / Satna deposit & withdrawal fee schedules + cap rules (with user-override support).
- `USD` / `EUR`: ACH / SEPA / Wire deposit & withdrawal fee schedules + settlement latency.

### 5.2 On-Chain EVM DEX & Gas Adapters (`viem` + `Multicall3`)

- **Full DEX Quoting Chains:**
  - **Ethereum** (`1`), **Arbitrum One** (`42161`), **Base** (`8453`), **Optimism** (`10`)
- **Withdrawal/Deposit Endpoint-Only Chains (v1):**
  - **Tron**, **TON**, **Solana** (participate as CEX withdrawal/deposit endpoints; no on-chain DEX swaps in v1).
- **RPC Transport:**
  - `viem` `createPublicClient` with `fallback()` across 2–3 keyless public RPCs per chain (e.g., PublicNode, official chain RPCs, LlamaRPC) + optional user-provided custom RPC URLs.
- **Canonical Multicall3:** `0xcA11bde05977b3631167028862bE2a173976CA11` on all 4 EVM chains.
- **DEX Protocols:**
  - **Uniswap v3** (Ethereum, Arbitrum, Base, Optimism): Batched `QuoterV2.quoteExactInputSingle` (trying canonical fee tiers `100`, `500`, `3000`, `10000` in one `Multicall3` call with `allowFailure: true`, picking the highest output).
  - **Uniswap v2 / Aerodrome** (Ethereum UniV2, Base Aerodrome volatile/stable): Batched `getReserves()` via `Multicall3` + local `bigint` constant-product ($x \cdot y = k$) and Solidly stable ($x^3 y + y^3 x = k$) math.
- **Custom ERC-20 Token Resolution (EVM Chains):**
  - Beyond the curated token list (`USDT`, `USDC`, `ETH`, `WBTC`, `ARB`, `OP`, `LINK`, `UNI`, plus `SOL`/`TON`/`TRX` endpoints), users may specify any `0x...` ERC-20 contract address on Ethereum, Arbitrum, Base, or Optimism.
  - A single batched `Multicall3` call reads `symbol()`, `decimals()`, and quotes Uniswap v3 pools against the chain's hub tokens (`WETH`, `USDC`, `USDT`) so arbitrary on-chain tokens route seamlessly from fiat or another chain.
- **On-Chain Gas & L2 L1-Data-Fee Reader:**
  - Reads live `eth_gasPrice` per chain (cached 30s).
  - On **Base & Optimism** (OP Stack): reads `GasPriceOracle.getL1Fee(sampleCalldata)` at `0x420000000000000000000000000000000000000F` inside the same `Multicall3` batch.
  - On **Arbitrum**: includes L1 calldata component using gas estimates / `ArbGasInfo` precompile (`0x000000000000000000000000000000000000006C`).
  - Converts total ETH gas cost into target/source asset value using cached ETH reference price.

### 5.3 Bridge Adapter (Wallet ↔ Wallet)

- **Across Protocol:** `GET https://app.across.to/api/suggested-fees` for fast L2↔L2 and L1↔L2 transfers (`USDC`, `USDT`, `ETH`/`WETH`), returning exact relayer fee + estimated fill time (~5–60s).
- **Canonical / CCTP Fallback:** Static model for Circle CCTP (`USDC` burn-and-mint) when Across is unavailable or excluded.

### 5.4 Static Fallback Snapshots

- Versioned JSON snapshots in `packages/core/src/data/` store baseline token registries, canonical pool addresses, fiat rail fees, and last-known CEX withdrawal fee tables.
- If a cloud datacenter IP is temporarily blocked by a `.ir` exchange API, the adapter marks itself degraded, uses fallback data where safe, and clearly tags affected steps as `"fallback"` in the UI/CLI.

---

## 6. Caching & $0 Hosting Architecture

### 6.1 Pluggable `CacheStore`

```ts
export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}
```

- **`MemoryCacheStore`** (`packages/core`): Bounded in-memory TTL map for CLI, tests, browser, and warm Worker isolates.
- **`CloudflareCacheStore`** (`apps/server`): Wraps Cloudflare's free `caches.default` Edge Cache API (unlimited reads/writes, $0).

### 6.2 Cache TTL Matrix

| Data Type | TTL |
| :-- | :-- |
| CEX L2 orderbooks | `10s` |
| On-chain `Multicall3` DEX quotes | `15s` |
| Full `/api/quote` HTTP response | `15s` (`stale-while-revalidate=30`) |
| Across bridge quotes | `20s` |
| CEX tickers / global reference prices | `30s` |
| EVM gas & L1 data fee oracle | `30s` |
| CEX withdrawal fee tables & active networks | `1h` (fallback snapshot if unreachable) |

### 6.3 Deployment Topology ($0/month)

- **Backend (`apps/server`):** Cloudflare Workers free tier (100k req/day) via `wrangler.jsonc`. Handles cached CEX fetches (solving browser CORS) and `/api/quote`.
- **Frontend (`apps/web`):** GitHub Pages via GitHub Actions (static Vite build with env-driven `base` path + SPA fallback) _or_ Cloudflare Pages.
- **Local Dev:** `bun run dev` runs Vite (`:3001`) + Hono on Bun (`:3000`) with zero cloud setup.

---

## 7. API Contract (`apps/server`)

Built with **Hono** and chained route handlers exporting `export type AppType = typeof routes` for end-to-end typed calls in `apps/web` via `hono/client` (`hc<AppType>`).

| Endpoint | Method | Purpose | Caching |
| :-- | :-- | :-- | :-- |
| `/api/health` | `GET` | Liveness + per-adapter circuit-breaker status | `no-store` |
| `/api/meta` | `GET` | Supported exchanges, chains, assets, fiat rails, presets | `max-age=300` |
| `/api/quote` | `GET` | Compute top-$K$ routes (`?from=&to=&amount=&mode=&rankBy=&exchanges=&chains=&dexes=&bridges=&defiOnly=`) | `max-age=15, swr=30` |

- Request parameters validated with `zod` (`@hono/zod-validator` or manual `safeParse` returning structured `400` errors).
- CORS configured via `c.env?.CORS_ORIGIN ?? localEnv.CORS_ORIGIN`.

---

## 8. CLI & Web UI Specifications

### 8.1 CLI (`packages/cli`)

```bash
route-kit quote 50000000 bank:IRT wallet:base:ETH --exchanges wallex,bitpin
route-kit quote 50 bank:USD wallet:arbitrum:USDC --mode exact-out
route-kit quote 1000 wallet:arbitrum:USDC wallet:base:ETH --rank fastest --defi-only --json
route-kit meta
```

- Flags: `--mode <exact-in|exact-out>`, `--rank <cheapest|fastest|balanced>`, `--exchanges <list>` (only use exchanges you have accounts on), `--exclude-exchanges <list>`, `--chains <list>`, `--dexes <list>`, `--bridges <list>`, `--defi-only`, `--max-routes <n>`, `--rpc <chain=url>`, `--json`, `--approval-gas`.
- Output: Ranked ASCII route table with step-by-step fee waterfall + bottom telemetry line (`Evaluated 42 routes · 1 Multicall3 RPC · 3 orderbooks · 210ms`).

### 8.2 Web UI (`apps/web`)

Built in **English** (with full `IRT`/Toman, `USD`, and `EUR` currency formatting) using `@route-kit/ui` (shadcn / Base UI + Tailwind v4) + TanStack Router:

- **Quote Builder:**
  - From / To pickers grouped by Venue (`Bank`, `Wallex`, `Bitpin`, `Pingi`, `Kraken`, `Wallet on Chain`) + curated Asset list + **Custom ERC-20 Address** input on EVM chains.
  - `Exact-In` / `Exact-Out` toggle + amount input + quick swap direction button.
  - **"My Accounts & Venues" Selector** (persisted in `localStorage`): toggle which exchanges you have accounts on (`Wallex`, `Bitpin`, `Pingi`, `Kraken`), allowed transit chains, DEX protocols, and bridges—plus 1-click quick filters (`All`, `Iranian CEXs`, `Global CEX`, `DeFi Only`). Unselected exchanges are skipped completely before quoting.
  - One-click **Demo Presets** (`50M IRT → ETH on Base`, `100M IRT → USDT on Tron`, `$1,000 USD → ARB on Arbitrum`, `500 USDC Arbitrum → Base`) so recruiters and users get instant value in 1 click.
  - Collapsible **Advanced Settings**: Cheapest/Fastest/Balanced toggle, **Taker (Market) / Maker (Limit)** toggle, per-exchange custom fee tiers, include approval gas toggle, custom RPC URLs.
- **Results Panel:**
  - Ranked route cards (`#1 Cheapest`, `Fastest`, runner-ups) with net received, effective rate, total fee %, and ETA.
  - Visual multi-hop timeline (`Bank → Bitpin → Arbitrum → Uniswap v3 → Wallet`).
  - Expandable **Fee Waterfall** showing exact breakdown (fiat rail, trading, orderbook slippage, withdrawal, L2 execution gas + L1 data fee, DEX pool, bridge).
  - **Live Telemetry Strip:** Paths evaluated, LazySP rounds, RPC calls (`Multicall3` batches), HTTP calls, cache hit ratio, latency, and any degraded-adapter badges.

---

## 9. Testing & Quality Standards

- **Unit Tests (`bun test`):**
  - Orderbook VWAP walking (exact-in, exact-out, multi-level fill, insufficient depth).
  - Uniswap v2 & Aerodrome stable/volatile `bigint` math against known reference vectors.
  - Modified Dijkstra + Penalty Top-$K$ diversity & cycle freedom.
  - Batched LazySP convergence (including slippage-triggered re-ranking of runner-up paths).
  - Exact-Out binary search convergence & precision bounds.
  - `Multicall3` batching & decoding with mocked `viem` transport.
  - Zod adapter parsers tested against captured real JSON/HTML fixtures for Wallex, Bitpin, Pingi, Kraken, and Across.
- **Opt-In Live Integration Tests:** `LIVE_TESTS=1 bun test` verifies real public endpoints and public EVM RPCs.
- **Code Quality:** All packages must pass `bun run check` (Ultracite), `bun run check-types`, `bun test`, and `bun run build`.

---

## 10. Implementation Roadmap

1. **Phase 1 — Workspace & Core Engine (`packages/core`)**
   - Add `packages/core` (`tsdown`, `viem`, `decimal.js`, `zod`, `"types": []`) and `test` task in `turbo.json`.
   - Implement domain types, `CacheStore`, `Decimal` orderbook walker, hub-pruned graph builder, Modified Dijkstra + Penalty Top-$K$, Batched LazySP, and Exact-Out solver with full unit tests.
2. **Phase 2 — CEX & Fiat Adapters**
   - Implement Wallex, Bitpin, Pingi, Kraken adapters + fiat rails (`IRT`, `USD`, `EUR`) + static fallback snapshots + fixture tests.
3. **Phase 3 — Direct On-Chain EVM & Bridge Adapters**
   - Implement `viem` `fallback()` client registry, `Multicall3` Uniswap v3 (`QuoterV2`) + Uniswap v2/Aerodrome (`getReserves`) adapters, OP Stack / Arbitrum L2 gas + L1-data-fee readers, non-EVM endpoints (`tron`, `ton`, `solana`), and Across bridge adapter.
4. **Phase 4 — Hono API (`apps/server`) & CLI (`packages/cli`)**
   - Make `apps/server` dual-compatible (Bun local + Cloudflare Workers `wrangler.jsonc` + `CloudflareCacheStore`), expose typed `/api/quote`, `/api/meta`, `/api/health` with `export type AppType`.
   - Build `packages/cli` with formatted fee waterfalls and `--json`.
5. **Phase 5 — Web UI (`apps/web`) & Deployment**
   - Build the interactive route explorer, presets, fee waterfall, and telemetry bar using `@route-kit/ui` + `hc<AppType>`.
   - Configure GitHub Pages + Cloudflare Workers deployment workflows and polish `README.md`.
