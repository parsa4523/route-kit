import {
  ALL_BRIDGE_IDS,
  ALL_CHAIN_IDS,
  ALL_DEX_IDS,
  ALL_EXCHANGE_IDS,
} from "@route-kit/core";
import type {
  BridgeId,
  ChainId,
  DexProtocolId,
  ExchangeId,
  RouteKitMeta,
} from "@route-kit/core";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@route-kit/ui/components/dialog";
import { Separator } from "@route-kit/ui/components/separator";
import { cn } from "@route-kit/ui/lib/utils";
import { CheckIcon } from "lucide-react";

import { VenueAvatar } from "@/components/venue-avatar";
import type { SavedVenuePreferences } from "@/lib/format";

interface VenuePreferencesProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meta: RouteKitMeta;
  prefs: SavedVenuePreferences;
  onChange: (next: SavedVenuePreferences) => void;
}

const toggleInArray = <T extends string>(list: T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

export const VenuePreferencesDialog = ({
  open,
  onOpenChange,
  meta,
  prefs,
  onChange,
}: VenuePreferencesProps) => {
  const applyQuickPreset = (preset: "all" | "iran" | "global" | "defi") => {
    if (preset === "all") {
      onChange({
        ...prefs,
        defiOnly: false,
        exchanges: [...ALL_EXCHANGE_IDS],
        chains: [...ALL_CHAIN_IDS],
        dexes: [...ALL_DEX_IDS],
        bridges: [...ALL_BRIDGE_IDS],
      });
      return;
    }
    if (preset === "iran") {
      onChange({
        ...prefs,
        defiOnly: false,
        exchanges: ["wallex", "bitpin", "pingi"],
      });
      return;
    }
    if (preset === "global") {
      onChange({
        ...prefs,
        defiOnly: false,
        exchanges: ["kraken"],
      });
      return;
    }
    onChange({
      ...prefs,
      defiOnly: true,
      exchanges: [],
    });
  };

  const isAllPreset =
    !prefs.defiOnly && prefs.exchanges.length === ALL_EXCHANGE_IDS.length;
  const isIranPreset =
    !prefs.defiOnly &&
    prefs.exchanges.length === 3 &&
    !prefs.exchanges.includes("kraken");
  const isGlobalPreset =
    !prefs.defiOnly &&
    prefs.exchanges.length === 1 &&
    prefs.exchanges[0] === "kraken";

  const quickProfiles: {
    id: "all" | "iran" | "global" | "defi";
    label: string;
    active: boolean;
  }[] = [
    { id: "all", label: "All Venues", active: isAllPreset },
    { id: "iran", label: "Iranian CEXs", active: isIranPreset },
    { id: "global", label: "Global CEX", active: isGlobalPreset },
    { id: "defi", label: "DeFi Only", active: prefs.defiOnly },
  ];

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[500px] p-0">
        <DialogHeader>
          <DialogTitle>Accounts &amp; Venues</DialogTitle>
          <DialogDescription>
            Unchecked exchanges are skipped before fetching — zero wasted API
            calls.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5 overflow-y-auto px-6 pb-6">
          {/* Quick Profile Pills */}
          <div className="flex flex-wrap gap-1.5">
            {quickProfiles.map((profile) => (
              <button
                className={cn(
                  "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-150 active:scale-95",
                  profile.active
                    ? "bg-primary text-primary-foreground"
                    : "bg-surface-chip text-muted-foreground hover:bg-surface-elevated hover:text-foreground"
                )}
                key={profile.id}
                onClick={() => applyQuickPreset(profile.id)}
                type="button"
              >
                {profile.label}
              </button>
            ))}
          </div>

          <Separator />

          {/* Exchanges */}
          <div className="flex flex-col gap-2.5">
            <span className="text-muted-foreground text-xs font-medium">
              Exchanges
            </span>
            <div className="grid grid-cols-2 gap-2">
              {meta.exchanges.map((ex) => {
                const checked =
                  !prefs.defiOnly && prefs.exchanges.includes(ex.id);
                return (
                  <button
                    className={cn(
                      "flex cursor-pointer items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-xs font-medium transition-all duration-150 active:scale-[0.98]",
                      checked
                        ? "border-foreground/18 bg-surface-elevated/80 text-foreground"
                        : "border-border bg-surface-well text-muted-foreground hover:border-foreground/10 hover:text-foreground"
                    )}
                    key={ex.id}
                    onClick={() => {
                      const nextEx = toggleInArray<ExchangeId>(
                        prefs.defiOnly ? [] : prefs.exchanges,
                        ex.id
                      );
                      onChange({
                        ...prefs,
                        defiOnly: nextEx.length === 0,
                        exchanges: nextEx,
                      });
                    }}
                    type="button"
                  >
                    <span className="flex items-center gap-2.5">
                      <VenueAvatar size="sm" venue={ex.id} />
                      <span>{ex.name}</span>
                    </span>
                    <span
                      className={cn(
                        "flex size-4 items-center justify-center rounded-full transition-all duration-150",
                        checked
                          ? "bg-primary text-primary-foreground scale-100"
                          : "border-border scale-90 border opacity-40"
                      )}
                    >
                      {checked ? (
                        <CheckIcon className="size-2.5" strokeWidth={3} />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Transit Chains */}
          <div className="flex flex-col gap-2.5">
            <span className="text-muted-foreground text-xs font-medium">
              Transit Chains
            </span>
            <div className="flex flex-wrap gap-2">
              {meta.chains.map((chain) => {
                const checked = prefs.chains.includes(chain.id);
                return (
                  <button
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-full border py-1.5 pr-3 pl-2 text-xs font-medium transition-all duration-150 active:scale-95",
                      checked
                        ? "border-foreground/18 bg-surface-elevated/80 text-foreground"
                        : "border-border bg-surface-well text-muted-foreground hover:border-foreground/10 hover:text-foreground"
                    )}
                    key={chain.id}
                    onClick={() =>
                      onChange({
                        ...prefs,
                        chains: toggleInArray<ChainId>(prefs.chains, chain.id),
                      })
                    }
                    type="button"
                  >
                    <VenueAvatar size="sm" venue={chain.id} />
                    <span>{chain.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* DEX Protocols & Bridges */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <span className="text-muted-foreground text-xs font-medium">
                DEX Protocols
              </span>
              <div className="flex flex-col gap-1.5">
                {meta.dexes.map((dex) => {
                  const checked = prefs.dexes.includes(dex.id);
                  return (
                    <button
                      className={cn(
                        "flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium transition-all duration-150 active:scale-[0.98]",
                        checked
                          ? "border-foreground/18 bg-surface-elevated/70 text-foreground"
                          : "border-border bg-surface-well text-muted-foreground hover:text-foreground"
                      )}
                      key={dex.id}
                      onClick={() =>
                        onChange({
                          ...prefs,
                          dexes: toggleInArray<DexProtocolId>(
                            prefs.dexes,
                            dex.id
                          ),
                        })
                      }
                      type="button"
                    >
                      <span className="flex items-center gap-2">
                        <VenueAvatar size="xs" venue={dex.id} />
                        <span>{dex.name}</span>
                      </span>
                      {checked ? (
                        <CheckIcon className="text-foreground size-3.5" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-muted-foreground text-xs font-medium">
                Cross-Chain Bridges
              </span>
              <div className="flex flex-col gap-1.5">
                {meta.bridges.map((bridge) => {
                  const checked = prefs.bridges.includes(bridge.id);
                  return (
                    <button
                      className={cn(
                        "flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium transition-all duration-150 active:scale-[0.98]",
                        checked
                          ? "border-foreground/18 bg-surface-elevated/70 text-foreground"
                          : "border-border bg-surface-well text-muted-foreground hover:text-foreground"
                      )}
                      key={bridge.id}
                      onClick={() =>
                        onChange({
                          ...prefs,
                          bridges: toggleInArray<BridgeId>(
                            prefs.bridges,
                            bridge.id
                          ),
                        })
                      }
                      type="button"
                    >
                      <span className="flex items-center gap-2">
                        <VenueAvatar size="xs" venue={bridge.id} />
                        <span>{bridge.name}</span>
                      </span>
                      {checked ? (
                        <CheckIcon className="text-foreground size-3.5" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
