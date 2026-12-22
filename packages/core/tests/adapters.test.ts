import { describe, expect, it } from "bun:test";

import {
  createRouteEngine,
  parseAcrossSuggestedFees,
  parseBitpinCurrencies,
  parseBitpinCurrencyDetail,
  parseBitpinMarkets,
  parseBitpinOrderbook,
  parseKrakenDepth,
  parseKrakenTickers,
  parsePingiCoinsSsr,
  parsePingiCurrencyInfoApi,
  parsePingiFeesSsr,
  parsePingiPricesApi,
  parseWallexDepth,
  parseWallexMarkets,
} from "../src/index";

describe("Adapter Zod fixture parsers", () => {
  it("parses Wallex markets (TMN -> IRT normalization + isZeroFee) and depth", () => {
    const marketsFixture = {
      result: {
        symbols: {
          USDTTMN: {
            symbol: "USDTTMN",
            baseAsset: "USDT",
            quoteAsset: "TMN",
            isZeroFee: true,
            stats: {
              bidPrice: "85000",
              askPrice: "85100",
              lastPrice: "85050",
              "24h_quoteVolume": "12500000000",
            },
          },
          ETHUSDT: {
            symbol: "ETHUSDT",
            baseAsset: "ETH",
            quoteAsset: "USDT",
            stats: {
              bidPrice: "3200",
              askPrice: "3205",
              lastPrice: "3202",
            },
          },
        },
      },
    };

    const tickers = parseWallexMarkets(marketsFixture);
    expect(tickers.length).toBe(2);
    const usdtIrt = tickers.find((t) => t.pair === "USDTTMN");
    expect(usdtIrt?.quote).toBe("IRT");
    expect(usdtIrt?.isZeroFee).toBe(true);

    const depth = parseWallexDepth(
      {
        result: {
          ask: [
            { price: "85100", quantity: "500" },
            { price: "85200", quantity: "1000" },
          ],
          bid: [{ price: "85000", quantity: "400" }],
        },
      },
      "USDTTMN",
      "USDT",
      "IRT"
    );
    expect(depth.asks.length).toBe(2);
    expect(depth.bids[0]?.price).toBe("85000");
  });

  it("parses Bitpin markets, orderbook, and currency network fees", () => {
    const markets = parseBitpinMarkets({
      results: [
        {
          code: "USDT_IRT",
          currency1: { code: "USDT" },
          currency2: { code: "IRT" },
          price: "85020",
          tradable: true,
        },
        {
          code: "DISABLED_IRT",
          currency1: { code: "FOO" },
          currency2: { code: "IRT" },
          price: "100",
          tradable: false,
        },
      ],
    });
    expect(markets.length).toBe(1);
    expect(markets[0]?.base).toBe("USDT");
    expect(markets[0]?.quote).toBe("IRT");

    const book = parseBitpinOrderbook(
      {
        asks: [
          ["85050", "300"],
          ["85150", "600"],
        ],
        bids: [["84980", "250"]],
      },
      "USDT_IRT",
      "USDT",
      "IRT"
    );
    expect(book.asks.length).toBe(2);
    expect(book.bids[0]?.quantity).toBe("250");

    const nets = parseBitpinCurrencies({
      results: [
        {
          code: "USDT",
          networks: [
            {
              code: "TRC20",
              withdraw_fee: "1.1",
              min_withdraw: "10",
              deposit_enable: true,
              withdraw_enable: true,
            },
            {
              code: "ARBITRUM",
              withdraw_fee: "0.55",
              min_withdraw: "10",
              deposit_enable: true,
              withdraw_enable: false,
            },
          ],
        },
      ],
    });
    expect(nets.length).toBe(2);
    expect(nets[0]?.chain).toBe("tron");
    expect(nets[1]?.chain).toBe("arbitrum");
    expect(nets[1]?.withdrawActive).toBe(false);

    const detailNets = parseBitpinCurrencyDetail({
      code: "USDT",
      currency_network_settings: [
        {
          network: {
            code: "ARBITRUM",
            can_deposit: true,
            can_withdraw: true,
            deposit_under_maintenance: false,
            withdraw_under_maintenance: false,
          },
          withdraw_commission: "0.60",
          withdraw_commission_type: "value",
          min_withdraw: "4.000000000000000000",
          deposit_under_maintenance: false,
          withdraw_under_maintenance: false,
        },
        {
          network: {
            code: "TRX",
            can_deposit: true,
            can_withdraw: true,
            deposit_under_maintenance: false,
            withdraw_under_maintenance: false,
          },
          withdraw_commission: "3.50",
          withdraw_commission_type: "value",
          min_withdraw: "7.000000000000000000",
          deposit_under_maintenance: false,
          withdraw_under_maintenance: true,
        },
        {
          network: { code: "PLASMA", can_deposit: false, can_withdraw: false },
          withdraw_commission: "0.00",
          withdraw_commission_type: "value",
        },
      ],
    });
    expect(detailNets.length).toBe(2);
    expect(detailNets[0]?.chain).toBe("arbitrum");
    expect(detailNets[0]?.withdrawFee).toBe("0.6");
    expect(detailNets[0]?.minWithdraw).toBe("4");
    expect(detailNets[0]?.withdrawActive).toBe(true);
    expect(detailNets[0]?.source).toBe("live");
    expect(detailNets[1]?.chain).toBe("tron");
    expect(detailNets[1]?.withdrawFee).toBe("3.5");
    expect(detailNets[1]?.withdrawActive).toBe(false);
    expect(detailNets[1]?.source).toBe("live");
  });

  it("parses Pingi SSR HTML for coins (including Rial -> IRT) and fee table", () => {
    const coinsHtml = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            coins: [
              {
                symbol: "USDT",
                priceRial: 851_000,
                priceUsdt: 1,
              },
              {
                symbol: "ETH",
                buyPrice: 272_500_000,
                sellPrice: 271_500_000,
                priceUsdt: 3201,
              },
            ],
          },
        },
      }
    )}</script></body></html>`;

    const tickers = parsePingiCoinsSsr(coinsHtml);
    const usdtIrt = tickers.find((t) => t.base === "USDT" && t.quote === "IRT");
    expect(usdtIrt).toBeDefined();
    expect(Number(usdtIrt?.last)).toBeCloseTo(85_100, 1);

    const feesHtml = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            fees: [
              {
                symbol: "USDT",
                networks: [
                  {
                    network: "TRC20",
                    networkFee: "1.25",
                    minimumWithdraw: "10",
                    depositActive: true,
                    withdrawActive: true,
                  },
                ],
              },
            ],
          },
        },
      }
    )}</script></body></html>`;

    const fees = parsePingiFeesSsr(feesHtml);
    expect(fees.length).toBe(1);
    expect(fees[0]?.chain).toBe("tron");
    expect(fees[0]?.withdrawFee).toBe("1.25");
  });

  it("parses Pingi React Query dehydratedState SSR format for markets and flat fees", () => {
    const dehydratedCoinsHtml = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            dehydratedState: {
              mutations: [],
              queries: [
                {
                  queryKey: ["markets"],
                  state: {
                    data: {
                      USDT_IRT: {
                        currency: "USDT",
                        market_to: "IRT",
                        current_price: 289_306,
                        market_volume: "14992296186",
                      },
                      ETH_USDT: {
                        currency: "ETH",
                        market_to: "USDT",
                        current_price: 1476.98,
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      }
    )}</script></body></html>`;

    const tickers = parsePingiCoinsSsr(dehydratedCoinsHtml);
    expect(tickers.length).toBe(2);
    const usdtIrt = tickers.find((t) => t.pair === "USDT_IRT");
    expect(usdtIrt?.last).toBe("289306");
    expect(usdtIrt?.quote).toBe("IRT");

    const dehydratedFeesHtml = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            dehydratedState: {
              mutations: [],
              queries: [
                {
                  queryKey: ["fees"],
                  state: {
                    data: [
                      {
                        tickerSymbol: "USDT",
                        blockChainTitle: "Tron",
                        blockChainNetwork: "TRC-20",
                        networkFee: "3.5000000000000",
                        minimumWithdraw: "5.0000000000000",
                        depositActive: true,
                        withdrawActive: true,
                      },
                      {
                        tickerSymbol: "ETH",
                        blockChainTitle: "Ethereum",
                        blockChainNetwork: "ERC-20",
                        networkFee: "0.0020000000000",
                        minimumWithdraw: "0.0100000000000",
                        depositActive: true,
                        withdrawActive: true,
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      }
    )}</script></body></html>`;

    const fees = parsePingiFeesSsr(dehydratedFeesHtml);
    expect(fees.length).toBe(2);
    expect(fees[0]?.chain).toBe("tron");
    expect(fees[0]?.withdrawFee).toBe("3.5");
    expect(fees[1]?.chain).toBe("ethereum");
    expect(fees[1]?.withdrawFee).toBe("0.002");
  });

  it("parses Pingi CORS-open JSON API for prices and currency fees", () => {
    const tickers = parsePingiPricesApi({
      statusCode: 200,
      ok: true,
      data: {
        USDT_IRT: {
          market: "USDT_IRT",
          marketId: 10,
          marketVolume: "15707354112.17",
          currentPrice: "293231.0000000000000",
        },
        BTC_USDT: {
          market: "BTC_USDT",
          marketId: 2,
          currentPrice: "88000.5",
        },
        DEAD_IRT: { market: "DEAD_IRT", currentPrice: "0" },
        BROKEN: { nope: true },
      },
    });
    expect(tickers.length).toBe(2);
    const usdtIrt = tickers.find((t) => t.pair === "USDT_IRT");
    expect(usdtIrt?.base).toBe("USDT");
    expect(usdtIrt?.quote).toBe("IRT");
    expect(usdtIrt?.last).toBe("293231");
    expect(usdtIrt?.source).toBe("live");
    const btcUsdt = tickers.find((t) => t.pair === "BTC_USDT");
    expect(btcUsdt?.base).toBe("WBTC");

    const fees = parsePingiCurrencyInfoApi({
      statusCode: 200,
      ok: true,
      data: [
        {
          tickerSymbol: "USDT",
          blockChainTitle: "Tron",
          blockChainNetwork: "TRC-20",
          networkFee: "1.2500000000000",
          minimumWithdraw: "5.0000000000000",
          depositActive: true,
          withdrawActive: false,
        },
        { tickerSymbol: "BTC", blockChainNetwork: "OMNILAYER" },
      ],
    });
    expect(fees.length).toBe(1);
    expect(fees[0]?.chain).toBe("tron");
    expect(fees[0]?.withdrawFee).toBe("1.25");
    expect(fees[0]?.withdrawActive).toBe(false);
  });

  it("parses Kraken tickers and depth snapshots", () => {
    const tickers = parseKrakenTickers({
      error: [],
      result: {
        XETHZUSD: {
          a: ["3202.5", "10", "10.000"],
          b: ["3201.0", "8", "8.000"],
          c: ["3201.5", "0.5"],
          v: ["1000", "25000"],
        },
        USDTZUSD: {
          a: ["1.0001", "50000", "50000"],
          b: ["0.9999", "50000", "50000"],
          c: ["1.0000", "100"],
        },
      },
    });
    expect(tickers.length).toBe(2);
    const eth = tickers.find((t) => t.base === "ETH" && t.quote === "USD");
    expect(eth?.ask).toBe("3202.5");

    const depth = parseKrakenDepth(
      {
        error: [],
        result: {
          XETHZUSD: {
            asks: [["3202.5", "12.5", 1_700_000_000]],
            bids: [["3201.0", "9.0", 1_700_000_000]],
          },
        },
      },
      "XETHZUSD",
      "ETH",
      "USD"
    );
    expect(depth.asks[0]?.quantity).toBe("12.5");
  });

  it("parses Across suggested-fees payload", () => {
    const parsed = parseAcrossSuggestedFees({
      totalRelayFee: {
        pct: "500000000000000",
        total: "450000",
      },
      estimatedFillTimeSec: 12,
      isAmountTooLow: false,
    });
    expect(parsed.relayFeeRaw).toBe(450_000n);
    expect(parsed.estimatedFillTimeSec).toBe(12);
    expect(parsed.isAmountTooLow).toBe(false);
  });
});

describe("RouteEngine end-to-end with graceful degradation & filter skipping", () => {
  it("skips unselected exchanges (0 HTTP calls to excluded CEXs) and degrades cleanly on network failure", async () => {
    const requestedUrls: string[] = [];

    const engine = createRouteEngine({
      fetchFn: (input) => {
        const url = String(input);
        requestedUrls.push(url);
        return Promise.reject(new Error("Simulated datacenter geo-block"));
      },
    });

    const response = await engine.quote({
      from: "bank:IRT",
      to: "wallet:tron:USDT",
      amount: "50000000",
      mode: "exact-in",
      filters: {
        includeExchanges: ["wallex"],
      },
    });

    // Should NEVER have touched bitpin, pingi, or kraken
    expect(requestedUrls.some((u) => u.includes("bitpin"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("pingi"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("kraken"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("wallex"))).toBe(true);

    // Should exclude non-live routes completely and report wallex as degraded
    expect(response.routes).toHaveLength(0);
    const wallexDegraded = response.telemetry.degradedAdapters.find(
      (d) => d.adapter === "wallex"
    );
    expect(wallexDegraded).toBeDefined();
    expect(wallexDegraded?.usedFallback).toBe(false);
  });

  it("excludes routes whose venue only has fallback withdrawal fees", async () => {
    const engine = createRouteEngine({
      cexAdapters: {
        kraken: {
          id: "kraken",
          fetchMarkets: () =>
            Promise.resolve([
              {
                pair: "USDTZUSD",
                base: "USDT",
                quote: "USD",
                bid: "0.9999",
                ask: "1.0001",
                last: "1",
                source: "live",
              },
            ]),
          fetchOrderbook: () =>
            Promise.resolve({
              pair: "USDTZUSD",
              base: "USDT",
              quote: "USD",
              asks: [{ price: "1.0001", quantity: "10000" }],
              bids: [{ price: "0.9999", quantity: "10000" }],
              timestamp: Date.now(),
              source: "live",
            }),
          fetchNetworks: () =>
            Promise.resolve([
              {
                asset: "USDT",
                chain: "arbitrum",
                withdrawFee: "1",
                minWithdraw: "5",
                minDeposit: "0",
                depositActive: true,
                withdrawActive: true,
                estimatedWithdrawSeconds: 120,
                estimatedDepositSeconds: 120,
                source: "fallback",
              },
            ]),
          getHealth: () => ({
            adapter: "kraken",
            kind: "cex",
            status: "healthy",
            failures: 0,
          }),
        },
      },
    });

    const response = await engine.quote({
      from: "bank:USD",
      to: "wallet:arbitrum:USDT",
      amount: "1000",
      mode: "exact-in",
      filters: { includeExchanges: ["kraken"] },
    });

    expect(response.routes).toHaveLength(0);
  });
});
