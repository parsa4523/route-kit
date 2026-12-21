import { EVM_CHAIN_IDS } from "@route-kit/core";
import type { ExchangeId, OrderType, RouteKitMeta } from "@route-kit/core";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@route-kit/ui/components/dialog";
import { Input } from "@route-kit/ui/components/input";
import { Separator } from "@route-kit/ui/components/separator";
import { Switch } from "@route-kit/ui/components/switch";
import { cn } from "@route-kit/ui/lib/utils";

import type { SavedVenuePreferences } from "@/lib/format";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meta: RouteKitMeta;
  orderType: OrderType;
  onOrderTypeChange: (next: OrderType) => void;
  includeApprovalGas: boolean;
  onIncludeApprovalGasChange: (next: boolean) => void;
  prefs: SavedVenuePreferences;
  onPrefsChange: (next: SavedVenuePreferences) => void;
}

export const SettingsDialog = ({
  open,
  onOpenChange,
  meta,
  orderType,
  onOrderTypeChange,
  includeApprovalGas,
  onIncludeApprovalGasChange,
  prefs,
  onPrefsChange,
}: SettingsDialogProps) => {
  const handleFeeTierChange = (
    exchange: ExchangeId,
    field: "makerBps" | "takerBps",
    raw: string
  ) => {
    const trimmed = raw.trim();
    const num = trimmed === "" ? undefined : Number(trimmed);
    const current = prefs.userFeeTiers[exchange] ?? {};
    onPrefsChange({
      ...prefs,
      userFeeTiers: {
        ...prefs.userFeeTiers,
        [exchange]: {
          ...current,
          [field]:
            num !== undefined && Number.isFinite(num) && num >= 0
              ? num
              : undefined,
        },
      },
    });
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[480px] p-0">
        <DialogHeader>
          <DialogTitle>Routing Settings</DialogTitle>
          <DialogDescription>
            Customize CEX execution behavior, EVM gas assumptions, exchange fee
            tiers, and custom RPC endpoints.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5 overflow-y-auto px-6 pb-6">
          {/* CEX Order Execution */}
          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-xs font-medium">
              CEX Order Execution
            </span>
            <div className="bg-surface-pill border-border grid grid-cols-2 gap-1 rounded-full border p-1">
              {(
                [
                  { id: "taker", label: "Taker (L2 Walk)" },
                  { id: "maker", label: "Maker (Limit)" },
                ] as const
              ).map((opt) => {
                const active = orderType === opt.id;
                return (
                  <button
                    className={cn(
                      "cursor-pointer rounded-full py-2 text-xs font-medium transition-all duration-150",
                      active
                        ? "bg-surface-elevated text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    key={opt.id}
                    onClick={() => onOrderTypeChange(opt.id)}
                    type="button"
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ERC-20 Approval Gas */}
          <div className="bg-surface-well border-border flex items-center justify-between gap-3 rounded-2xl border px-4 py-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-foreground text-xs font-medium">
                Include ERC-20 Approval Gas
              </span>
              <span className="text-muted-foreground text-[11px]">
                Add first-time token approval overhead (~48k gas)
              </span>
            </div>
            <Switch
              checked={includeApprovalGas}
              onCheckedChange={onIncludeApprovalGasChange}
            />
          </div>

          <Separator />

          {/* Custom Exchange Fee Tiers */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground text-xs font-medium">
                Custom Exchange Fee Tiers (bps)
              </span>
              <span className="text-subtle-foreground text-[11px]">
                Taker / Maker
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {meta.exchanges.map((ex) => (
                <div
                  className="grid grid-cols-[1fr_82px_82px] items-center gap-2 text-xs"
                  key={ex.id}
                >
                  <span className="text-foreground font-medium">{ex.name}</span>
                  <Input
                    className="h-9 rounded-xl font-mono text-xs"
                    inputMode="numeric"
                    onChange={(e) =>
                      handleFeeTierChange(ex.id, "takerBps", e.target.value)
                    }
                    placeholder={`T ${ex.defaultTakerBps}`}
                    value={prefs.userFeeTiers[ex.id]?.takerBps ?? ""}
                  />
                  <Input
                    className="h-9 rounded-xl font-mono text-xs"
                    inputMode="numeric"
                    onChange={(e) =>
                      handleFeeTierChange(ex.id, "makerBps", e.target.value)
                    }
                    placeholder={`M ${ex.defaultMakerBps}`}
                    value={prefs.userFeeTiers[ex.id]?.makerBps ?? ""}
                  />
                </div>
              ))}
            </div>
          </div>

          <Separator />

          {/* Custom EVM RPC URLs */}
          <div className="flex flex-col gap-2.5">
            <span className="text-muted-foreground text-xs font-medium">
              Custom EVM RPC URLs (optional)
            </span>
            <div className="flex flex-col gap-2">
              {EVM_CHAIN_IDS.map((chain) => (
                <Input
                  className="h-9 rounded-xl font-mono text-xs"
                  key={chain}
                  onChange={(e) =>
                    onPrefsChange({
                      ...prefs,
                      customRpcs: {
                        ...prefs.customRpcs,
                        [chain]: e.target.value,
                      },
                    })
                  }
                  placeholder={`${chain} RPC (https://...)`}
                  value={prefs.customRpcs[chain] ?? ""}
                />
              ))}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
