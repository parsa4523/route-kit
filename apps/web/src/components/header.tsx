import type { AdapterHealthStatus, DegradedAdapterInfo } from "@route-kit/core";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@route-kit/ui/components/dropdown-menu";
import { Separator } from "@route-kit/ui/components/separator";
import { cn } from "@route-kit/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  LayersIcon,
  RefreshCwIcon,
  Settings2Icon,
} from "lucide-react";

import { VenueAvatar } from "@/components/venue-avatar";

import { ModeToggle } from "./mode-toggle";

interface HeaderProps {
  apiStatus: "ok" | "degraded" | "offline" | "loading";
  healthAdapters: AdapterHealthStatus[];
  degradedAdapters: DegradedAdapterInfo[];
  refreshingHealth?: boolean;
  onRefreshHealth: () => void;
  venuesSummary: string;
  hasCustomSettings: boolean;
  onOpenVenues: () => void;
  onOpenSettings: () => void;
}

const getStatusConfig = (
  status: HeaderProps["apiStatus"],
  degradedCount: number
): { label: string; dotClass: string; headline: string; summary: string } => {
  if (status === "offline") {
    return {
      label: "Offline",
      dotClass: "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.6)]",
      headline: "Routing API unreachable",
      summary: "Cannot reach the local backend server. Check if it is running.",
    };
  }
  if (status === "degraded") {
    const countText =
      degradedCount > 0
        ? `${degradedCount} ${degradedCount === 1 ? "source" : "sources"} fallback`
        : "Partial fallback";
    return {
      label: countText,
      dotClass: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.55)]",
      headline: "Live routing with partial fallback",
      summary:
        "Core API is online. One or more upstream feeds used fallback data.",
    };
  }
  if (status === "loading") {
    return {
      label: "Connecting",
      dotClass: "bg-zinc-400 animate-pulse",
      headline: "Checking data feeds",
      summary: "Connecting to routing server and verifying adapter status.",
    };
  }
  return {
    label: "Live",
    dotClass: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]",
    headline: "All feeds operational",
    summary: "Live CEX orderbooks, Multicall3 EVM pools, and bridge quotes.",
  };
};

const getAdapterDotClass = (status: AdapterHealthStatus["status"]): string => {
  if (status === "healthy") {
    return "bg-emerald-400";
  }
  if (status === "degraded") {
    return "bg-amber-400";
  }
  return "bg-rose-400";
};

const formatAdapterLabel = (adapter: string): string => {
  if (adapter.startsWith("evm:")) {
    const chain = adapter.slice(4);
    return `${chain.charAt(0).toUpperCase()}${chain.slice(1)} RPC`;
  }
  if (adapter.startsWith("bridge:")) {
    const bridge = adapter.slice(7);
    return `${bridge.charAt(0).toUpperCase()}${bridge.slice(1)}`;
  }
  return `${adapter.charAt(0).toUpperCase()}${adapter.slice(1)}`;
};

const Header = ({
  apiStatus,
  healthAdapters,
  degradedAdapters,
  refreshingHealth = false,
  onRefreshHealth,
  venuesSummary,
  hasCustomSettings,
  onOpenVenues,
  onOpenSettings,
}: HeaderProps) => {
  const statusInfo = getStatusConfig(apiStatus, degradedAdapters.length);
  const degradedMap = new Map(
    degradedAdapters.map((item) => [item.adapter, item])
  );

  return (
    <header className="w-full">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <Link className="group flex items-center gap-2.5 outline-none" to="/">
            <span className="bg-surface-well border-border group-hover:border-foreground/20 flex size-8 items-center justify-center rounded-full border transition-all duration-200 group-active:scale-95">
              <svg
                aria-hidden="true"
                className="text-foreground size-4"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle cx="6.5" cy="17.5" fill="currentColor" r="2.2" />
                <circle cx="17.5" cy="6.5" fill="currentColor" r="2.2" />
                <path
                  d="M8.5 15.5C11.5 12.5 12.5 11.5 15.5 8.5"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeWidth="2"
                />
                <circle
                  cx="17.5"
                  cy="17.5"
                  fill="currentColor"
                  fillOpacity="0.35"
                  r="1.8"
                />
              </svg>
            </span>
            <span className="text-foreground text-[15px] font-semibold tracking-tight">
              route-kit
            </span>
          </Link>

          {/* Interactive Live Status Pill with Adapter Health Popover */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  aria-label="Inspect API and adapter health"
                  className="bg-surface-well border-border text-muted-foreground hover:border-foreground/15 hover:text-foreground focus-visible:ring-ring/50 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-all duration-150 outline-none focus-visible:ring-2 active:scale-[0.97]"
                  type="button"
                />
              }
            >
              <span
                className={cn("size-1.5 rounded-full", statusInfo.dotClass)}
              />
              <span>{statusInfo.label}</span>
              <ChevronDownIcon className="text-subtle-foreground size-3" />
            </DropdownMenuTrigger>

            <DropdownMenuContent align="start" className="w-[300px] p-3">
              <div className="flex items-start justify-between gap-2 pb-2.5">
                <div className="flex flex-col gap-0.5">
                  <span className="text-foreground text-xs font-semibold">
                    {statusInfo.headline}
                  </span>
                  <span className="text-muted-foreground text-[11px] leading-snug">
                    {statusInfo.summary}
                  </span>
                </div>
                <button
                  aria-label="Refresh health status"
                  className="bg-surface-chip text-muted-foreground hover:bg-surface-elevated hover:text-foreground flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors outline-none"
                  disabled={refreshingHealth}
                  onClick={onRefreshHealth}
                  title="Refresh adapter status"
                  type="button"
                >
                  <RefreshCwIcon
                    className={cn(
                      "size-3.5",
                      refreshingHealth && "animate-spin"
                    )}
                  />
                </button>
              </div>

              {degradedAdapters.length > 0 ? (
                <>
                  <Separator />
                  <div className="flex flex-col gap-1.5 py-2.5">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-amber-400 uppercase">
                      <AlertTriangleIcon className="size-3" />
                      Last Quote Fallbacks
                    </span>
                    {degradedAdapters.map((item) => (
                      <div
                        className="flex items-start gap-2 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11px]"
                        key={item.adapter}
                      >
                        <VenueAvatar size="xs" venue={item.adapter} />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-foreground font-medium">
                            {formatAdapterLabel(item.adapter)}
                          </span>
                          <span className="text-muted-foreground truncate text-[10px]">
                            {item.reason}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}

              {healthAdapters.length > 0 ? (
                <>
                  <Separator />
                  <div className="flex flex-col gap-1.5 pt-2.5">
                    <span className="text-subtle-foreground text-[10px] font-semibold tracking-wider uppercase">
                      Adapter Health
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {healthAdapters.map((adapter) => {
                        const fallback = degradedMap.get(adapter.adapter);
                        const effectiveStatus = fallback
                          ? "degraded"
                          : adapter.status;
                        return (
                          <div
                            className="bg-surface-pill border-border flex items-center justify-between gap-1.5 rounded-xl border px-2 py-1.5 text-[11px]"
                            key={adapter.adapter}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <VenueAvatar size="xs" venue={adapter.adapter} />
                              <span className="text-foreground truncate">
                                {formatAdapterLabel(adapter.adapter)}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "size-1.5 shrink-0 rounded-full",
                                getAdapterDotClass(effectiveStatus)
                              )}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex items-center gap-2">
          <button
            className="bg-surface-well border-border text-muted-foreground hover:border-foreground/15 hover:text-foreground focus-visible:ring-ring/50 flex h-9 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition-all duration-150 outline-none focus-visible:ring-2 active:scale-[0.97]"
            onClick={onOpenVenues}
            type="button"
          >
            <LayersIcon className="size-3.5" />
            <span className="hidden sm:inline">{venuesSummary}</span>
            <span className="sm:hidden">Venues</span>
          </button>

          <button
            aria-label="Routing settings"
            className="bg-surface-well border-border text-muted-foreground hover:border-foreground/15 hover:text-foreground focus-visible:ring-ring/50 relative flex size-9 cursor-pointer items-center justify-center rounded-full border transition-all duration-150 outline-none focus-visible:ring-2 active:scale-[0.95]"
            onClick={onOpenSettings}
            type="button"
          >
            <Settings2Icon className="size-4" />
            {hasCustomSettings ? (
              <span className="bg-foreground border-background absolute top-1.5 right-1.5 size-2 rounded-full border" />
            ) : null}
          </button>

          <ModeToggle />
        </div>
      </div>
    </header>
  );
};

export default Header;
