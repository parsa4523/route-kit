import { cn } from "@route-kit/ui/lib/utils";
import { LandmarkIcon } from "lucide-react";
import { useState } from "react";

export interface VenueBrand {
  id: string;
  label: string;
  domain?: string;
  color: string;
  short: string;
  isBank?: boolean;
}

const VENUE_BRANDS: Record<string, VenueBrand> = {
  bank: {
    id: "bank",
    label: "Bank Rail",
    color: "#10B981",
    short: "B",
    isBank: true,
  },
  wallex: {
    id: "wallex",
    label: "Wallex",
    domain: "wallex.ir",
    color: "#2563EB",
    short: "W",
  },
  bitpin: {
    id: "bitpin",
    label: "Bitpin",
    domain: "bitpin.ir",
    color: "#16A34A",
    short: "B",
  },
  pingi: {
    id: "pingi",
    label: "Pingi",
    domain: "pingi.co",
    color: "#F59E0B",
    short: "P",
  },
  kraken: {
    id: "kraken",
    label: "Kraken",
    domain: "kraken.com",
    color: "#7132F5",
    short: "K",
  },
  "uniswap-v3": {
    id: "uniswap-v3",
    label: "Uniswap v3",
    domain: "uniswap.org",
    color: "#FF007A",
    short: "U",
  },
  "uniswap-v2": {
    id: "uniswap-v2",
    label: "Uniswap v2",
    domain: "uniswap.org",
    color: "#FF007A",
    short: "U",
  },
  aerodrome: {
    id: "aerodrome",
    label: "Aerodrome",
    domain: "aerodrome.finance",
    color: "#0052FF",
    short: "A",
  },
  across: {
    id: "across",
    label: "Across Protocol",
    domain: "across.to",
    color: "#6CF9D8",
    short: "A",
  },
  cctp: {
    id: "cctp",
    label: "Circle CCTP",
    domain: "circle.com",
    color: "#0073C3",
    short: "C",
  },
  ethereum: {
    id: "ethereum",
    label: "Ethereum",
    domain: "ethereum.org",
    color: "#627EEA",
    short: "E",
  },
  arbitrum: {
    id: "arbitrum",
    label: "Arbitrum",
    domain: "arbitrum.io",
    color: "#28A0F0",
    short: "A",
  },
  base: {
    id: "base",
    label: "Base",
    domain: "base.org",
    color: "#0052FF",
    short: "B",
  },
  optimism: {
    id: "optimism",
    label: "Optimism",
    domain: "optimism.io",
    color: "#FF0420",
    short: "O",
  },
  tron: {
    id: "tron",
    label: "Tron",
    domain: "tron.network",
    color: "#EB0029",
    short: "T",
  },
  ton: {
    id: "ton",
    label: "TON",
    domain: "ton.org",
    color: "#0098EA",
    short: "T",
  },
  solana: {
    id: "solana",
    label: "Solana",
    domain: "solana.com",
    color: "#9945FF",
    short: "S",
  },
};

const VENUE_KEYWORD_MATCHERS: readonly [string, keyof typeof VENUE_BRANDS][] = [
  ["wallex", "wallex"],
  ["bitpin", "bitpin"],
  ["pingi", "pingi"],
  ["kraken", "kraken"],
  ["uniswap", "uniswap-v3"],
  ["aerodrome", "aerodrome"],
  ["across", "across"],
  ["cctp", "cctp"],
  ["circle", "cctp"],
  ["ethereum", "ethereum"],
  ["arbitrum", "arbitrum"],
  ["base", "base"],
  ["optimism", "optimism"],
  ["tron", "tron"],
  ["ton", "ton"],
  ["solana", "solana"],
  ["bank", "bank"],
  ["shetab", "bank"],
];

export const resolveVenueBrand = (rawVenue: string): VenueBrand => {
  const normalized = rawVenue.trim().toLowerCase();
  const direct = VENUE_BRANDS[normalized];
  if (direct) {
    return direct;
  }

  for (const [keyword, brandKey] of VENUE_KEYWORD_MATCHERS) {
    if (normalized.includes(keyword)) {
      const matched = VENUE_BRANDS[brandKey];
      if (matched) {
        return matched;
      }
    }
  }

  return {
    id: normalized || "unknown",
    label: rawVenue,
    color: "#52525B",
    short: rawVenue.trim().charAt(0).toUpperCase() || "?",
  };
};

interface VenueAvatarProps {
  venue: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

const getSizeClasses = (size: "xs" | "sm" | "md" | "lg") => {
  if (size === "xs") {
    return { box: "size-4", text: "text-[8px]", icon: "size-2.5" };
  }
  if (size === "sm") {
    return { box: "size-5", text: "text-[9px]", icon: "size-3" };
  }
  if (size === "lg") {
    return { box: "size-8", text: "text-xs", icon: "size-4" };
  }
  return { box: "size-6", text: "text-[10px]", icon: "size-3.5" };
};

export const VenueAvatar = ({
  venue,
  size = "md",
  className,
}: VenueAvatarProps) => {
  const brand = resolveVenueBrand(venue);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const faviconUrls = brand.domain
    ? [
        `https://www.google.com/s2/favicons?domain=${encodeURIComponent(brand.domain)}&sz=64`,
        `https://${brand.domain}/favicon.ico`,
      ]
    : [];

  const activeUrl = faviconUrls[sourceIndex];
  const dims = getSizeClasses(size);

  if (brand.isBank) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full text-white shadow-inner",
          dims.box,
          className
        )}
        style={{ backgroundColor: brand.color }}
        title={brand.label}
      >
        <LandmarkIcon className={dims.icon} />
      </span>
    );
  }

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold text-white shadow-inner",
        dims.box,
        className
      )}
      style={{
        backgroundColor: loaded && activeUrl ? "#1C1C1C" : brand.color,
      }}
      title={brand.label}
    >
      {!loaded || !activeUrl ? (
        <span className={cn("leading-none select-none", dims.text)}>
          {brand.short}
        </span>
      ) : null}

      {activeUrl ? (
        <img
          alt={`${brand.label} logo`}
          className={cn(
            "absolute inset-0 size-full rounded-full object-cover p-[2px] transition-opacity duration-200",
            loaded ? "opacity-100" : "opacity-0"
          )}
          decoding="async"
          loading="lazy"
          onError={() => {
            setLoaded(false);
            setSourceIndex((idx) => idx + 1);
          }}
          onLoad={() => setLoaded(true)}
          referrerPolicy="no-referrer"
          src={activeUrl}
        />
      ) : null}
    </span>
  );
};
