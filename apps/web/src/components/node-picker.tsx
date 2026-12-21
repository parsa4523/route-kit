import { isErc20Address, isEvmChain } from "@route-kit/core";
import type { RouteKitMeta } from "@route-kit/core";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@route-kit/ui/components/dialog";
import { Input } from "@route-kit/ui/components/input";
import { cn } from "@route-kit/ui/lib/utils";
import {
  CheckIcon,
  ChevronDownIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";
import { useState } from "react";

import { AssetIcon, getAssetName } from "@/components/asset-icon";
import { VenueAvatar } from "@/components/venue-avatar";
import { parseNodeParts } from "@/lib/format";

interface NodePickerProps {
  id: string;
  label: string;
  value: string;
  meta: RouteKitMeta;
  onChange: (nextNodeId: string) => void;
}

interface VenueEntry {
  key: string;
  venueKind: "bank" | "cex" | "wallet";
  venueId: string;
  name: string;
  subtitle: string;
  assets: string[];
  allowCustomErc20: boolean;
}

const CEX_ASSETS: Record<string, string[]> = {
  wallex: [
    "IRT",
    "USDT",
    "USDC",
    "ETH",
    "WBTC",
    "ARB",
    "OP",
    "TON",
    "TRX",
    "SOL",
  ],
  bitpin: ["IRT", "USDT", "USDC", "ETH", "ARB", "OP", "TON", "TRX", "SOL"],
  pingi: ["IRT", "USDT", "USDC", "ETH", "TON", "TRX", "SOL"],
  kraken: [
    "USD",
    "EUR",
    "USDT",
    "USDC",
    "ETH",
    "WBTC",
    "ARB",
    "OP",
    "LINK",
    "UNI",
    "SOL",
    "TON",
    "TRX",
  ],
};

const composeNodeId = (
  venueKind: "bank" | "cex" | "wallet",
  venueId: string,
  asset: string
): string => {
  if (venueKind === "bank") {
    return `bank:${asset}`;
  }
  return `${venueKind}:${venueId}:${asset}`;
};

const buildVenues = (meta: RouteKitMeta): VenueEntry[] => [
  {
    key: "bank",
    venueKind: "bank",
    venueId: "bank",
    name: "Bank / Fiat",
    subtitle: "Shetab · ACH · SEPA",
    assets: meta.fiatRails.map((r) => r.currency),
    allowCustomErc20: false,
  },
  ...meta.exchanges.map((ex) => ({
    key: `cex:${ex.id}`,
    venueKind: "cex" as const,
    venueId: ex.id,
    name: ex.name,
    subtitle: ex.region === "iran" ? "Iranian CEX" : "Global CEX",
    assets: CEX_ASSETS[ex.id] ?? ["USDT", "ETH"],
    allowCustomErc20: false,
  })),
  ...meta.chains.map((chain) => ({
    key: `wallet:${chain.id}`,
    venueKind: "wallet" as const,
    venueId: chain.id,
    name: chain.name,
    subtitle: chain.isEvm ? "EVM Wallet" : "On-Chain Wallet",
    assets: chain.supportedAssets,
    allowCustomErc20: isEvmChain(chain.id),
  })),
];

type CategoryFilter = "all" | "bank" | "cex" | "wallet";

const CATEGORY_TABS: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "bank", label: "Bank" },
  { id: "cex", label: "CEX" },
  { id: "wallet", label: "Wallet" },
];

const getVisibleAssetItems = (
  filteredVenues: VenueEntry[],
  activeVenueKey: string,
  queryLower: string,
  isQueryErc20: boolean
) => {
  const items: {
    nodeId: string;
    venue: VenueEntry;
    asset: string;
    assetName: string;
  }[] = [];

  if (queryLower.length > 0 && !isQueryErc20) {
    for (const venue of filteredVenues) {
      for (const asset of venue.assets) {
        const assetName = getAssetName(asset);
        const haystack =
          `${asset} ${assetName} ${venue.name} ${venue.venueId}`.toLowerCase();
        if (haystack.includes(queryLower)) {
          items.push({
            nodeId: composeNodeId(venue.venueKind, venue.venueId, asset),
            venue,
            asset,
            assetName,
          });
        }
      }
    }
    return items;
  }

  const activeVenue = filteredVenues.find((v) => v.key === activeVenueKey);
  if (!activeVenue) {
    return items;
  }

  for (const asset of activeVenue.assets) {
    items.push({
      nodeId: composeNodeId(activeVenue.venueKind, activeVenue.venueId, asset),
      venue: activeVenue,
      asset,
      assetName: getAssetName(asset),
    });
  }
  return items;
};

const resolveActiveVenueKey = (
  filteredVenues: VenueEntry[],
  selectedVenueKey: string | null,
  venueKind: "bank" | "cex" | "wallet",
  venueId: string
): string => {
  if (
    selectedVenueKey &&
    filteredVenues.some((v) => v.key === selectedVenueKey)
  ) {
    return selectedVenueKey;
  }
  const currentKey = venueKind === "bank" ? "bank" : `${venueKind}:${venueId}`;
  if (filteredVenues.some((v) => v.key === currentKey)) {
    return currentKey;
  }
  return filteredVenues[0]?.key ?? "bank";
};

export const NodePicker = ({
  id,
  label,
  value,
  meta,
  onChange,
}: NodePickerProps) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [selectedVenueKey, setSelectedVenueKey] = useState<string | null>(null);

  const venues = buildVenues(meta);
  const parsed = parseNodeParts(value);
  const displaySymbol = isErc20Address(parsed.asset)
    ? `${parsed.asset.slice(0, 6)}..${parsed.asset.slice(-3)}`
    : parsed.asset;

  const filteredVenues =
    category === "all"
      ? venues
      : venues.filter((v) => v.venueKind === category);

  const activeVenueKey = resolveActiveVenueKey(
    filteredVenues,
    selectedVenueKey,
    parsed.venueKind,
    parsed.venueId
  );

  const trimmedQuery = query.trim();
  const queryLower = trimmedQuery.toLowerCase();
  const isQueryErc20 = isErc20Address(trimmedQuery);

  const visibleItems = getVisibleAssetItems(
    filteredVenues,
    activeVenueKey,
    queryLower,
    isQueryErc20
  );

  const evmVenues = venues.filter((v) => v.allowCustomErc20);

  const handleSelect = (nextNodeId: string) => {
    onChange(nextNodeId);
    setOpen(false);
    setQuery("");
  };

  return (
    <>
      <button
        aria-label={`Select ${label} asset and venue`}
        className="group bg-surface-pill border-border hover:border-foreground/18 hover:bg-surface-pill/80 focus-visible:ring-ring/50 flex shrink-0 cursor-pointer items-center gap-2.5 rounded-full border py-2 pr-3 pl-2.5 transition-all duration-150 outline-none focus-visible:ring-2 active:scale-[0.97]"
        id={id}
        onClick={() => {
          setSelectedVenueKey(
            parsed.venueKind === "bank"
              ? "bank"
              : `${parsed.venueKind}:${parsed.venueId}`
          );
          setOpen(true);
        }}
        type="button"
      >
        <AssetIcon
          asset={parsed.asset}
          size="md"
          venueId={parsed.venueId}
          venueKind={parsed.venueKind}
        />
        <span className="text-foreground text-[17px] leading-none font-semibold tracking-tight">
          {displaySymbol}
        </span>
        <ChevronDownIcon className="text-muted-foreground group-hover:text-foreground size-4 transition-transform duration-200 group-hover:translate-y-0.5" />
      </button>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="p-0">
          <DialogHeader>
            <DialogTitle>Select {label}</DialogTitle>
            <DialogDescription>
              Choose any Bank rail, CEX balance, on-chain wallet, or paste an
              ERC-20 address.
            </DialogDescription>
          </DialogHeader>

          {/* Search Bar */}
          <div className="px-5 pb-3">
            <div className="relative flex items-center">
              <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3.5 size-4" />
              <Input
                autoFocus
                className="h-11 rounded-2xl pl-10 text-sm"
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ETH, IRT, Base, Kraken, or 0x..."
                value={query}
              />
            </div>
          </div>

          {/* Category Pills */}
          <div className="flex items-center gap-1.5 px-5 pb-3">
            {CATEGORY_TABS.map((tab) => {
              const active = category === tab.id;
              return (
                <button
                  className={cn(
                    "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-150 active:scale-95",
                    active
                      ? "bg-surface-elevated text-foreground"
                      : "text-muted-foreground hover:bg-surface-chip hover:text-foreground"
                  )}
                  key={tab.id}
                  onClick={() => {
                    setCategory(tab.id);
                    setSelectedVenueKey(null);
                  }}
                  type="button"
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Venue Chips Strip (hidden during text search) */}
          {queryLower.length === 0 ? (
            <div className="border-border flex flex-wrap gap-1.5 border-y px-5 py-3">
              {filteredVenues.map((venue) => {
                const isSelected = venue.key === activeVenueKey;
                return (
                  <button
                    className={cn(
                      "flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all duration-150 active:scale-95",
                      isSelected
                        ? "border-foreground/20 bg-surface-elevated text-foreground"
                        : "border-border bg-surface-well text-muted-foreground hover:border-foreground/12 hover:text-foreground"
                    )}
                    key={venue.key}
                    onClick={() => setSelectedVenueKey(venue.key)}
                    type="button"
                  >
                    <VenueAvatar
                      size="sm"
                      venue={
                        venue.venueKind === "bank" ? "bank" : venue.venueId
                      }
                    />
                    <span>{venue.name}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Custom ERC-20 quick resolution when user pastes 0x... */}
          {isQueryErc20 ? (
            <div className="flex flex-col gap-1.5 px-4 py-3">
              <span className="text-muted-foreground flex items-center gap-1.5 px-2 text-xs font-medium">
                <SparklesIcon className="size-3.5" />
                Custom ERC-20 detected — choose EVM network:
              </span>
              {evmVenues.map((venue) => {
                const nodeId = composeNodeId(
                  "wallet",
                  venue.venueId,
                  trimmedQuery
                );
                return (
                  <button
                    className="hover:bg-surface-elevated/70 flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2.5 text-left transition-colors"
                    key={nodeId}
                    onClick={() => handleSelect(nodeId)}
                    type="button"
                  >
                    <div className="flex items-center gap-3">
                      <AssetIcon
                        asset={trimmedQuery}
                        size="md"
                        venueId={venue.venueId}
                        venueKind="wallet"
                      />
                      <div className="flex flex-col">
                        <span className="font-mono text-xs font-medium">
                          {trimmedQuery.slice(0, 10)}...{trimmedQuery.slice(-6)}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {venue.name} · Resolved via Multicall3
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            /* Asset List */
            <div className="flex max-h-[320px] flex-col gap-0.5 overflow-y-auto px-3 py-2.5">
              {visibleItems.length === 0 ? (
                <div className="text-muted-foreground py-10 text-center text-xs">
                  No matching assets or venues found.
                </div>
              ) : (
                visibleItems.map((item) => {
                  const isCurrent = item.nodeId === value;
                  return (
                    <button
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2.5 text-left transition-all duration-150 active:scale-[0.99]",
                        isCurrent
                          ? "bg-surface-elevated/90"
                          : "hover:bg-surface-elevated/55"
                      )}
                      key={item.nodeId}
                      onClick={() => handleSelect(item.nodeId)}
                      type="button"
                    >
                      <div className="flex items-center gap-3">
                        <AssetIcon
                          asset={item.asset}
                          size="lg"
                          venueId={item.venue.venueId}
                          venueKind={item.venue.venueKind}
                        />
                        <div className="flex flex-col">
                          <span className="text-foreground text-sm font-semibold">
                            {item.asset}
                          </span>
                          <span className="text-muted-foreground text-xs">
                            {item.assetName} · {item.venue.name}
                          </span>
                        </div>
                      </div>

                      {isCurrent ? (
                        <span className="bg-primary text-primary-foreground flex size-5 items-center justify-center rounded-full">
                          <CheckIcon className="size-3" strokeWidth={2.8} />
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};
