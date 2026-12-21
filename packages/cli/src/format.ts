import type { QuoteResponse, RouteKitMeta, RouteResult } from "@route-kit/core";
import pc from "picocolors";

const formatDuration = (seconds: number): string => {
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const mins = Math.round(seconds / 60);
  if (mins < 60) {
    return `${mins}m`;
  }
  const hours = (seconds / 3600).toFixed(1);
  return `${hours}h`;
};

const formatTags = (route: RouteResult): string => {
  if (route.tags.length === 0) {
    return "";
  }
  return route.tags
    .map((tag) => {
      if (tag === "cheapest") {
        return pc.bgGreen(pc.black(" CHEAPEST "));
      }
      if (tag === "fastest") {
        return pc.bgCyan(pc.black(" FASTEST "));
      }
      return pc.bgYellow(pc.black(" DIRECT "));
    })
    .join(" ");
};

const formatConfidence = (confidence: RouteResult["confidence"]): string => {
  if (confidence === "live") {
    return pc.green("LIVE");
  }
  if (confidence === "partial") {
    return pc.yellow("PARTIAL");
  }
  return pc.dim("ESTIMATED");
};

const formatSourceBadge = (
  source: "live" | "estimated" | "fallback"
): string => {
  if (source === "live") {
    return pc.green("[live]");
  }
  if (source === "fallback") {
    return pc.yellow("[fallback]");
  }
  return pc.dim("[est]");
};

const formatRouteCard = (route: RouteResult): string => {
  const lines: string[] = [];
  const hopsSummary = route.steps.map((s) => s.venue).join(" -> ");
  const header = [
    pc.bold(`#${route.rank}`),
    formatTags(route),
    formatConfidence(route.confidence),
    pc.dim(`| ${hopsSummary}`),
  ]
    .filter((p) => p.length > 0)
    .join(" ");

  lines.push(
    header,
    `  In: ${pc.bold(route.amountIn)}  ->  Out: ${pc.bold(pc.green(route.amountOut))}  |  Fee: ${pc.yellow(`${route.totalFeePercent}%`)}  |  ETA: ${pc.cyan(formatDuration(route.totalEstimatedSeconds))}`
  );

  for (let i = 0; i < route.steps.length; i += 1) {
    const step = route.steps[i];
    if (!step) {
      continue;
    }
    const sourceBadge = formatSourceBadge(step.source);

    lines.push(
      `  ${pc.dim(`${i + 1}.`)} ${step.label} ${sourceBadge} (${step.amountIn} ${step.assetIn} -> ${step.amountOut} ${step.assetOut}, ~${formatDuration(step.estimatedSeconds)})`
    );

    for (const fee of step.fees) {
      const bpsText = fee.rateBps
        ? ` (${(fee.rateBps / 100).toFixed(2)}%)`
        : "";
      const normText = fee.amountInSourceUnit
        ? pc.dim(` ~ ${fee.amountInSourceUnit}`)
        : "";
      lines.push(
        `     ${pc.dim("└")} ${fee.label}: ${fee.amount} ${fee.asset}${bpsText}${normText}`
      );
    }

    for (const warn of step.warnings) {
      lines.push(`     ${pc.yellow("!")} ${pc.yellow(warn)}`);
    }
  }

  return lines.join("\n");
};

export const formatQuoteResponse = (response: QuoteResponse): string => {
  const lines: string[] = [
    pc.bold(
      `route-kit  ${response.request.from} -> ${response.request.to}  (${response.request.mode}, ${response.request.rankBy}, ${response.request.orderType})`
    ),
    pc.dim("─".repeat(78)),
  ];

  if (response.routes.length === 0) {
    lines.push(
      pc.red(
        "No viable routes found for the given constraints. Try relaxing --exchanges, --chains, or --max-hops."
      )
    );
  } else {
    for (const route of response.routes) {
      lines.push(formatRouteCard(route), pc.dim("─".repeat(78)));
    }
  }

  const t = response.telemetry;
  const telemetryLine = [
    `Evaluated ${t.evaluatedPaths} states`,
    `${t.lazyRounds} LazySP rounds`,
    `${t.multicallBatches} Multicall3 (${t.rpcCalls} RPC)`,
    `${t.httpCalls} HTTP`,
    `${t.cacheHits} cache hits`,
    `${t.durationMs}ms`,
  ].join(" · ");

  lines.push(pc.dim(telemetryLine));

  if (t.degradedAdapters.length > 0) {
    const names = t.degradedAdapters.map((d) => d.adapter).join(", ");
    lines.push(pc.yellow(`Degraded adapters (fallback active): ${names}`));
  }

  return lines.join("\n");
};

export const formatMetaResponse = (meta: RouteKitMeta): string => {
  const lines: string[] = [
    pc.bold("route-kit Supported Venues & Assets"),
    pc.dim("─".repeat(60)),
    `${pc.bold("Exchanges:")} ${meta.exchanges.map((e) => `${e.id} (${e.fiatCurrencies.join("/")})`).join(", ")}`,
    `${pc.bold("Chains:")} ${meta.chains.map((c) => `${c.id}${c.supportsDex ? " [DEX]" : ""}`).join(", ")}`,
    `${pc.bold("DEXs:")} ${meta.dexes.map((d) => d.id).join(", ")}`,
    `${pc.bold("Bridges:")} ${meta.bridges.map((b) => b.id).join(", ")}`,
    `${pc.bold("Hub Assets:")} ${meta.hubAssets.join(", ")}`,
    "",
    pc.bold("Demo Presets:"),
    ...meta.presets.map(
      (p) => `  - ${p.label}: route-kit quote ${p.amount} ${p.from} ${p.to}`
    ),
  ];
  return lines.join("\n");
};
