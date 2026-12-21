import { createRouteEngine } from "@route-kit/core";
import { Command } from "commander";
import pc from "picocolors";

import { formatMetaResponse, formatQuoteResponse } from "./format";
import { buildQuoteRequestFromCli } from "./parse";
import type { CliQuoteOptions } from "./parse";

const collectList = (value: string, previous: string[]): string[] => [
  ...previous,
  value,
];

const program = new Command();

program
  .name("route-kit")
  .description(
    "Multi-venue CeFi + DeFi transfer and fiat-to-wallet route optimizer"
  )
  .version("1.0.0");

program
  .command("quote")
  .description("Find optimal transfer routes between two venue:asset nodes")
  .argument("<amount>", "Positive decimal amount")
  .argument("<from>", 'Source node (e.g. "bank:IRT", "wallet:arbitrum:USDC")')
  .argument("<to>", 'Destination node (e.g. "wallet:base:ETH", "bank:IRT")')
  .option("--mode <mode>", "exact-in | exact-out", "exact-in")
  .option("--rank <rankBy>", "cheapest | fastest | balanced", "cheapest")
  .option("--order-type <type>", "taker | maker", "taker")
  .option("--exchanges <list>", "Allowlist of CEXs (comma-separated)")
  .option("--exclude-exchanges <list>", "Denylist of CEXs (comma-separated)")
  .option("--chains <list>", "Allowlist of chains (comma-separated)")
  .option("--exclude-chains <list>", "Denylist of chains (comma-separated)")
  .option("--dexes <list>", "Allowlist of DEXs (comma-separated)")
  .option("--bridges <list>", "Allowlist of bridges (comma-separated)")
  .option("--defi-only", "Disable CEX hops completely", false)
  .option("--max-routes <n>", "Maximum routes to return", "4")
  .option("--max-hops <n>", "Maximum hops per route", "5")
  .option(
    "--rpc <chain=url>",
    "Custom RPC URL override (repeatable)",
    collectList,
    []
  )
  .option("--approval-gas", "Include ERC-20 approval gas in DEX swaps", false)
  .option("--json", "Output raw JSON response", false)
  .action(
    async (
      amount: string,
      from: string,
      to: string,
      options: CliQuoteOptions
    ) => {
      try {
        const request = buildQuoteRequestFromCli(amount, from, to, options);
        const engine = createRouteEngine();
        const response = await engine.quote(request);

        if (options.json) {
          process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
        } else {
          process.stdout.write(`${formatQuoteResponse(response)}\n`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        process.stderr.write(`${pc.red(`Error: ${message}`)}\n`);
        process.exitCode = 1;
      }
    }
  );

program
  .command("meta")
  .description("List supported exchanges, chains, DEXs, bridges, and presets")
  .option("--json", "Output raw JSON metadata", false)
  .action((options: { json?: boolean }) => {
    const engine = createRouteEngine();
    const meta = engine.getMeta();
    if (options.json) {
      process.stdout.write(`${JSON.stringify(meta, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatMetaResponse(meta)}\n`);
    }
  });

program.parse();
