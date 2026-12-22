# `route-kit`

An open-source, multi-venue **CeFi + DeFi** transfer and fiat-to-wallet route optimizer powered by direct EVM smart-contract reads (`viem` + `Multicall3`), live CEX L2 orderbook walking, and **Batched Lazy Shortest Path (`LazySP`)** search — designed to run end-to-end on **$0/month** infrastructure.

## Highlights

- **Full bidirectional routing:** `Bank <-> CEX <-> Wallet`, `CEX <-> CEX`, and `Wallet <-> Wallet`.
- **Exact-In & Exact-Out modes:** Spend `X` to maximize received at destination, or receive exact `Y` via bracketed binary search (`< 0.01%` tolerance) to minimize total spent.
- **Direct on-chain reads (zero DEX aggregator APIs):** Quotes Uniswap v3 (`QuoterV2` across fee tiers `100 / 500 / 3000 / 10000`), Uniswap v2, and Aerodrome (volatile & Solidly stable `x^3y + y^3x = k`) plus OP Stack `GasPriceOracle.getL1Fee()` and Arbitrum `ArbGasInfo` in **1 `Multicall3` `eth_call` per chain** over keyless public RPCs with `viem` `fallback()`.
- **Custom ERC-20 token resolution:** Pass any `0x...` ERC-20 address on Ethereum, Arbitrum, Base, or Optimism — resolved in a single `Multicall3` call (`symbol()`, `decimals()`, hub quotes).
- **Regional + Global CEXs:** Wallex, Bitpin, Pingi (`IRT`/Toman normalized) + Kraken (`USD`, `EUR`, crypto) using keyless public endpoints, `Decimal` L2 orderbook VWAP walking (taker & maker modes), and versioned fallback snapshots.
- **3-Stage Search Pipeline:**
  1. **Depth-Limited Hub-Asset Pruning** (`USDT`, `USDC`, `ETH`, `WBTC` + query endpoints) + pre-fetch filter skipping (unchecked exchanges trigger 0 HTTP calls).
  2. **Modified Dijkstra + Penalty-Based Top-K** using optimistic lower bounds (0 RPC/orderbook calls in Stage 2) and `1.08x` soft venue penalties for genuinely diverse routes.
  3. **Batched LazySP:** Deduplicates & batch-quotes dynamic edges in parallel and automatically re-ranks runner-ups if live slippage degrades an optimistic winner.

## Monorepo Layout

```text
route-kit/
├── packages/
│   ├── core/        # @route-kit/core — strictly isomorphic routing engine, adapters, viem/Multicall3 quoters
│   ├── cli/         # @route-kit/cli  — terminal CLI (commander + picocolors)
│   ├── ui/          # @route-kit/ui   — shared shadcn / Base UI + Tailwind v4 components
│   └── config/      # @route-kit/config — shared TypeScript presets
└── apps/
    ├── proxy/       # Tiny allowlisted streaming CORS proxy (Cloudflare Worker) for Wallex + Pingi
    └── web/         # Vite + React 19 + TanStack Router SPA — runs @route-kit/core in the browser
```

## Quick Start

```bash
bun install
bun run build
bun run dev
```

- Web UI: `http://localhost:3001`
- CORS proxy: `http://localhost:3000` (only needed for live Wallex / Pingi data)

## CLI Usage

```bash
# Fiat to L2 wallet (restricted to exchanges where you hold accounts)
bun packages/cli/dist/index.mjs quote 50000000 bank:IRT wallet:base:ETH --exchanges wallex,bitpin

# Exact-Out mode: receive exact 50 USDC on Arbitrum from USD bank
bun packages/cli/dist/index.mjs quote 50 bank:USD wallet:arbitrum:USDC --mode exact-out

# Pure DeFi cross-chain routing with JSON output
bun packages/cli/dist/index.mjs quote 1000 wallet:arbitrum:USDC wallet:base:ETH --rank fastest --defi-only --json

# Inspect supported exchanges, chains, DEXs, bridges, and presets
bun packages/cli/dist/index.mjs meta
```

## Architecture: engine in the browser

The whole routing engine (`@route-kit/core`) runs in the browser. Bitpin, Kraken, Across and the public EVM RPCs send permissive CORS headers, so they are called directly. Wallex (CORS limited to `wallex.ir`) and Pingi (no CORS headers) go through `apps/proxy`, which forwards only an exact allowlist and streams the upstream body without parsing it (well under the Workers Free 10 ms CPU limit).

| Proxy request | Upstream |
| :-- | :-- |
| `GET /?url=https://api.wallex.ir/v1/markets` | Wallex tickers (10 s edge cache) |
| `GET /?url=https://api.wallex.ir/v1/depth?symbol=…` | Wallex orderbook (10 s edge cache) |
| `GET /?url=https://pingi.co/coins` or `/fee` | Pingi SSR tickers / fees (30 s edge cache) |

Set `VITE_PROXY_URL` in `apps/web` to the proxy origin. If unset, Wallex/Pingi are fetched directly, fail CORS and degrade to the versioned fallback snapshots.

## Testing & Verification

```bash
bun run check        # Ultracite (Oxlint + Oxfmt)
bun run check-types  # Strict TypeScript across all workspaces
bun test             # Unit & fixture tests (orderbook, AMM bigint, Dijkstra, LazySP, Exact-Out, Multicall3, Zod fixtures, CORS proxy, CLI)
bun run build        # Build core, CLI, and web SPA

# Opt-in live network & public RPC integration test
LIVE_TESTS=1 bun test
```

## $0/month Deployment

- **CORS proxy (`apps/proxy`):** Cloudflare Workers free tier (`apps/proxy/wrangler.jsonc`, `.github/workflows/deploy-proxy.yml`); upstream responses are cached at the edge via `fetch(..., { cf: { cacheTtl } })`.
- **Web (`apps/web`):** GitHub Pages static SPA (`.github/workflows/deploy-web.yml`) with `VITE_BASE_PATH`, `VITE_PROXY_URL` (repo variable) and `404.html` SPA fallback.
