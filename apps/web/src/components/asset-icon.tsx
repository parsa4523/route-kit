import { isErc20Address } from "@route-kit/core";
import { cn } from "@route-kit/ui/lib/utils";
import { LandmarkIcon } from "lucide-react";

interface AssetBadgeConfig {
  bg: string;
  fg: string;
  label: string;
  name: string;
}

const ASSET_CONFIGS: Record<string, AssetBadgeConfig> = {
  ETH: {
    bg: "#627EEA",
    fg: "#FFFFFF",
    label: "ETH",
    name: "Ethereum",
  },
  USDT: {
    bg: "#26A17B",
    fg: "#FFFFFF",
    label: "₮",
    name: "Tether USD",
  },
  USDC: {
    bg: "#2775CA",
    fg: "#FFFFFF",
    label: "$",
    name: "USD Coin",
  },
  WBTC: {
    bg: "#F7931A",
    fg: "#FFFFFF",
    label: "₿",
    name: "Wrapped Bitcoin",
  },
  ARB: {
    bg: "#28A0F0",
    fg: "#FFFFFF",
    label: "A",
    name: "Arbitrum",
  },
  OP: {
    bg: "#FF0420",
    fg: "#FFFFFF",
    label: "OP",
    name: "Optimism",
  },
  SOL: {
    bg: "#9945FF",
    fg: "#FFFFFF",
    label: "S",
    name: "Solana",
  },
  TON: {
    bg: "#0098EA",
    fg: "#FFFFFF",
    label: "T",
    name: "Toncoin",
  },
  TRX: {
    bg: "#EB0029",
    fg: "#FFFFFF",
    label: "X",
    name: "TRON",
  },
  LINK: {
    bg: "#375BD2",
    fg: "#FFFFFF",
    label: "L",
    name: "Chainlink",
  },
  UNI: {
    bg: "#FF007A",
    fg: "#FFFFFF",
    label: "U",
    name: "Uniswap",
  },
  IRT: {
    bg: "#10B981",
    fg: "#FFFFFF",
    label: "T",
    name: "Iranian Toman",
  },
  USD: {
    bg: "#16A34A",
    fg: "#FFFFFF",
    label: "$",
    name: "US Dollar",
  },
  EUR: {
    bg: "#2563EB",
    fg: "#FFFFFF",
    label: "€",
    name: "Euro",
  },
};

const VENUE_BADGE_COLORS: Record<string, { bg: string; short: string }> = {
  bank: { bg: "#10B981", short: "B" },
  ethereum: { bg: "#627EEA", short: "E" },
  arbitrum: { bg: "#28A0F0", short: "A" },
  base: { bg: "#0052FF", short: "B" },
  optimism: { bg: "#FF0420", short: "O" },
  tron: { bg: "#EB0029", short: "T" },
  ton: { bg: "#0098EA", short: "T" },
  solana: { bg: "#9945FF", short: "S" },
  wallex: { bg: "#3B82F6", short: "W" },
  bitpin: { bg: "#22C55E", short: "B" },
  pingi: { bg: "#F59E0B", short: "P" },
  kraken: { bg: "#7132F5", short: "K" },
};

export const getAssetName = (asset: string): string => {
  if (isErc20Address(asset)) {
    return `${asset.slice(0, 6)}...${asset.slice(-4)}`;
  }
  return ASSET_CONFIGS[asset.toUpperCase()]?.name ?? asset.toUpperCase();
};

const renderAssetGlyph = (upper: string) => {
  if (upper === "ETH") {
    return (
      <svg
        aria-hidden="true"
        className="size-[58%]"
        fill="none"
        viewBox="0 0 24 24"
      >
        <path
          d="M12 2.5L6.2 12.1L12 15.6L17.8 12.1L12 2.5Z"
          fill="currentColor"
          fillOpacity="0.95"
        />
        <path
          d="M12 16.9L6.2 13.4L12 21.5L17.8 13.4L12 16.9Z"
          fill="currentColor"
          fillOpacity="0.72"
        />
      </svg>
    );
  }
  if (upper === "USDT") {
    return (
      <svg
        aria-hidden="true"
        className="size-[56%]"
        fill="none"
        viewBox="0 0 24 24"
      >
        <path d="M5 6.5H19V9.2H13.5V18.5H10.5V9.2H5V6.5Z" fill="currentColor" />
        <ellipse
          cx="12"
          cy="12.6"
          rx="6.2"
          ry="1.7"
          stroke="currentColor"
          strokeWidth="1.6"
        />
      </svg>
    );
  }
  if (upper === "USDC") {
    return (
      <svg
        aria-hidden="true"
        className="size-[58%]"
        fill="none"
        viewBox="0 0 24 24"
      >
        <path
          d="M8.5 6.2C6.4 7.6 5.2 9.7 5.2 12C5.2 14.3 6.4 16.4 8.5 17.8M15.5 6.2C17.6 7.6 18.8 9.7 18.8 12C18.8 14.3 17.6 16.4 15.5 17.8"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.9"
        />
        <path
          d="M12 6.8V17.2M14.3 9.7C14.3 8.6 13.3 8 12 8C10.7 8 9.7 8.6 9.7 9.6C9.7 10.7 10.6 11.2 12 11.5C13.4 11.8 14.4 12.4 14.4 13.6C14.4 14.8 13.4 15.6 12 15.6C10.5 15.6 9.5 14.9 9.5 13.8"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }
  if (upper === "TON") {
    return (
      <svg
        aria-hidden="true"
        className="size-[54%]"
        fill="none"
        viewBox="0 0 24 24"
      >
        <path
          d="M6.2 6.5H17.8C18.8 6.5 19.4 7.6 18.9 8.5L12 19.5L5.1 8.5C4.6 7.6 5.2 6.5 6.2 6.5Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="2.1"
        />
        <path d="M12 6.5V19.2" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    );
  }
  if (upper === "SOL") {
    return (
      <svg
        aria-hidden="true"
        className="size-[54%]"
        fill="none"
        viewBox="0 0 24 24"
      >
        <path
          d="M6.5 7.5H18.5L16.8 9.8H4.8L6.5 7.5ZM4.8 11.2H16.8L18.5 13.5H6.5L4.8 11.2ZM6.5 14.9H18.5L16.8 17.2H4.8L6.5 14.9Z"
          fill="currentColor"
        />
      </svg>
    );
  }

  const config = ASSET_CONFIGS[upper];
  const text = config?.label ?? upper.slice(0, 2);
  return (
    <span className="text-[11px] leading-none font-bold tracking-tight">
      {text}
    </span>
  );
};

interface AssetIconProps {
  asset: string;
  venueKind?: "bank" | "cex" | "wallet";
  venueId?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

export const AssetIcon = ({
  asset,
  venueKind,
  venueId,
  size = "md",
  className,
}: AssetIconProps) => {
  const upper = isErc20Address(asset) ? "ERC" : asset.toUpperCase();
  const config = ASSET_CONFIGS[upper];
  const bg = config?.bg ?? "#3F3F46";
  const fg = config?.fg ?? "#FFFFFF";

  let sizeClasses = "size-7";
  let badgeSizeClasses = "size-3.5 text-[7px]";
  if (size === "sm") {
    sizeClasses = "size-6";
    badgeSizeClasses = "size-3 text-[6px]";
  } else if (size === "lg") {
    sizeClasses = "size-9";
    badgeSizeClasses = "size-4 text-[8px]";
  }

  const venueKey = venueKind === "bank" ? "bank" : (venueId ?? "");
  const venueBadge = VENUE_BADGE_COLORS[venueKey];

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-full shadow-inner",
        sizeClasses,
        className
      )}
      style={{ backgroundColor: bg, color: fg }}
    >
      {renderAssetGlyph(upper)}

      {venueBadge && venueKind ? (
        <span
          className={cn(
            "border-surface-pill absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full border-[1.5px] font-bold text-white",
            badgeSizeClasses
          )}
          style={{ backgroundColor: venueBadge.bg }}
        >
          {venueKind === "bank" ? (
            <LandmarkIcon className="size-2" />
          ) : (
            venueBadge.short
          )}
        </span>
      ) : null}
    </span>
  );
};
