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
import { Button } from "@route-kit/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@route-kit/ui/components/card";
import { Checkbox } from "@route-kit/ui/components/checkbox";
import { Label } from "@route-kit/ui/components/label";
import { Separator } from "@route-kit/ui/components/separator";

import type { SavedVenuePreferences } from "@/lib/format";

interface VenuePreferencesProps {
  meta: RouteKitMeta;
  prefs: SavedVenuePreferences;
  onChange: (next: SavedVenuePreferences) => void;
}

const toggleInArray = <T extends string>(list: T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

export const VenuePreferences = ({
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>My Accounts &amp; Venues</CardTitle>
        <CardDescription>
          Unchecked exchanges are skipped before fetching — zero wasted API
          calls.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-1.5">
          <Button
            onClick={() => applyQuickPreset("all")}
            size="xs"
            type="button"
            variant={
              !prefs.defiOnly &&
              prefs.exchanges.length === ALL_EXCHANGE_IDS.length
                ? "default"
                : "outline"
            }
          >
            All
          </Button>
          <Button
            onClick={() => applyQuickPreset("iran")}
            size="xs"
            type="button"
            variant={
              !prefs.defiOnly &&
              prefs.exchanges.length === 3 &&
              !prefs.exchanges.includes("kraken")
                ? "default"
                : "outline"
            }
          >
            Iranian CEXs
          </Button>
          <Button
            onClick={() => applyQuickPreset("global")}
            size="xs"
            type="button"
            variant={
              !prefs.defiOnly &&
              prefs.exchanges.length === 1 &&
              prefs.exchanges[0] === "kraken"
                ? "default"
                : "outline"
            }
          >
            Global CEX
          </Button>
          <Button
            onClick={() => applyQuickPreset("defi")}
            size="xs"
            type="button"
            variant={prefs.defiOnly ? "default" : "outline"}
          >
            DeFi Only
          </Button>
        </div>

        <Separator />

        <div className="flex flex-col gap-2">
          <span className="text-muted-foreground text-xs font-medium">
            Exchanges
          </span>
          <div className="grid grid-cols-2 gap-2">
            {meta.exchanges.map((ex) => {
              const checked =
                !prefs.defiOnly && prefs.exchanges.includes(ex.id);
              const id = `pref-ex-${ex.id}`;
              return (
                <Label
                  className="cursor-pointer font-normal"
                  htmlFor={id}
                  key={ex.id}
                >
                  <Checkbox
                    checked={checked}
                    id={id}
                    onCheckedChange={() => {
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
                  />
                  <span>{ex.name}</span>
                </Label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-muted-foreground text-xs font-medium">
            Transit Chains
          </span>
          <div className="grid grid-cols-2 gap-2">
            {meta.chains.map((chain) => {
              const checked = prefs.chains.includes(chain.id);
              const id = `pref-chain-${chain.id}`;
              return (
                <Label
                  className="cursor-pointer font-normal"
                  htmlFor={id}
                  key={chain.id}
                >
                  <Checkbox
                    checked={checked}
                    id={id}
                    onCheckedChange={() =>
                      onChange({
                        ...prefs,
                        chains: toggleInArray<ChainId>(prefs.chains, chain.id),
                      })
                    }
                  />
                  <span>{chain.name}</span>
                </Label>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-xs font-medium">
              DEX Protocols
            </span>
            <div className="flex flex-col gap-2">
              {meta.dexes.map((dex) => {
                const checked = prefs.dexes.includes(dex.id);
                const id = `pref-dex-${dex.id}`;
                return (
                  <Label
                    className="cursor-pointer font-normal"
                    htmlFor={id}
                    key={dex.id}
                  >
                    <Checkbox
                      checked={checked}
                      id={id}
                      onCheckedChange={() =>
                        onChange({
                          ...prefs,
                          dexes: toggleInArray<DexProtocolId>(
                            prefs.dexes,
                            dex.id
                          ),
                        })
                      }
                    />
                    <span>{dex.name}</span>
                  </Label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-xs font-medium">
              Bridges
            </span>
            <div className="flex flex-col gap-2">
              {meta.bridges.map((bridge) => {
                const checked = prefs.bridges.includes(bridge.id);
                const id = `pref-bridge-${bridge.id}`;
                return (
                  <Label
                    className="cursor-pointer font-normal"
                    htmlFor={id}
                    key={bridge.id}
                  >
                    <Checkbox
                      checked={checked}
                      id={id}
                      onCheckedChange={() =>
                        onChange({
                          ...prefs,
                          bridges: toggleInArray<BridgeId>(
                            prefs.bridges,
                            bridge.id
                          ),
                        })
                      }
                    />
                    <span>{bridge.name}</span>
                  </Label>
                );
              })}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};
