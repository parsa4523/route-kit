import { isErc20Address, isEvmChain } from "@route-kit/core";
import type { RouteKitMeta } from "@route-kit/core";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@route-kit/ui/components/field";
import { Input } from "@route-kit/ui/components/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@route-kit/ui/components/select";

interface NodePickerProps {
  id: string;
  label: string;
  value: string;
  meta: RouteKitMeta;
  onChange: (nextNodeId: string) => void;
}

interface VenueOption {
  value: string;
  label: string;
  group: "Bank" | "CEX" | "Wallet";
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

const CUSTOM_TOKEN_SENTINEL = "__CUSTOM_ERC20__";

const parseParts = (nodeId: string): { venueKey: string; asset: string } => {
  const parts = nodeId.split(":");
  if (parts[0] === "bank" && parts[1]) {
    return { venueKey: "bank", asset: parts[1] };
  }
  if ((parts[0] === "cex" || parts[0] === "wallet") && parts[1] && parts[2]) {
    return { venueKey: `${parts[0]}:${parts[1]}`, asset: parts[2] };
  }
  return { venueKey: "bank", asset: "IRT" };
};

const composeNodeId = (venueKey: string, asset: string): string => {
  if (venueKey === "bank") {
    return `bank:${asset}`;
  }
  return `${venueKey}:${asset}`;
};

const resolveCustomAddressValue = (asset: string): string => {
  if (isErc20Address(asset)) {
    return asset;
  }
  if (asset === CUSTOM_TOKEN_SENTINEL) {
    return "";
  }
  return asset;
};

export const NodePicker = ({
  id,
  label,
  value,
  meta,
  onChange,
}: NodePickerProps) => {
  const venueOptions: VenueOption[] = [
    {
      value: "bank",
      label: "Bank (Fiat Rail)",
      group: "Bank",
      assets: meta.fiatRails.map((r) => r.currency),
      allowCustomErc20: false,
    },
    ...meta.exchanges.map((ex) => ({
      value: `cex:${ex.id}`,
      label: `${ex.name} (CEX)`,
      group: "CEX" as const,
      assets: CEX_ASSETS[ex.id] ?? ["USDT", "ETH"],
      allowCustomErc20: false,
    })),
    ...meta.chains.map((chain) => ({
      value: `wallet:${chain.id}`,
      label: `${chain.name} Wallet`,
      group: "Wallet" as const,
      assets: chain.supportedAssets,
      allowCustomErc20: isEvmChain(chain.id),
    })),
  ];

  const { venueKey, asset } = parseParts(value);
  const activeVenue =
    venueOptions.find((v) => v.value === venueKey) ?? venueOptions[0];

  const isCustomActive =
    Boolean(activeVenue?.allowCustomErc20) &&
    (isErc20Address(asset) ||
      asset === CUSTOM_TOKEN_SENTINEL ||
      !(activeVenue?.assets.includes(asset) ?? false));

  const venueSelectItems = venueOptions.map((v) => ({
    value: v.value,
    label: v.label,
  }));

  const assetSelectItems = [
    ...(activeVenue?.assets ?? []).map((sym) => ({
      value: sym,
      label: sym,
    })),
    ...(activeVenue?.allowCustomErc20
      ? [{ value: CUSTOM_TOKEN_SENTINEL, label: "Custom ERC-20 (0x...)" }]
      : []),
  ];

  const selectedAssetDropdown = isCustomActive ? CUSTOM_TOKEN_SENTINEL : asset;
  const customAddressValue = resolveCustomAddressValue(asset);

  const bankVenues = venueOptions.filter((v) => v.group === "Bank");
  const cexVenues = venueOptions.filter((v) => v.group === "CEX");
  const walletVenues = venueOptions.filter((v) => v.group === "Wallet");

  const handleVenueChange = (nextVenueKey: string | null) => {
    if (!nextVenueKey) {
      return;
    }
    const target = venueOptions.find((v) => v.value === nextVenueKey);
    if (!target) {
      return;
    }
    const nextAsset = target.assets.includes(asset)
      ? asset
      : (target.assets[0] ?? "USDT");
    onChange(composeNodeId(nextVenueKey, nextAsset));
  };

  const handleAssetChange = (nextAsset: string | null) => {
    if (!nextAsset) {
      return;
    }
    onChange(composeNodeId(venueKey, nextAsset));
  };

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.35fr_1fr]">
        <Select
          items={venueSelectItems}
          onValueChange={handleVenueChange}
          value={venueKey}
        >
          <SelectTrigger className="w-full" id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectLabel>Bank / Fiat</SelectLabel>
              {bankVenues.map((v) => (
                <SelectItem key={v.value} value={v.value}>
                  {v.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>Centralized Exchanges</SelectLabel>
              {cexVenues.map((v) => (
                <SelectItem key={v.value} value={v.value}>
                  {v.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>On-Chain Wallets</SelectLabel>
              {walletVenues.map((v) => (
                <SelectItem key={v.value} value={v.value}>
                  {v.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          items={assetSelectItems}
          onValueChange={handleAssetChange}
          value={selectedAssetDropdown}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {assetSelectItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {isCustomActive ? (
        <div className="flex flex-col gap-1 pt-1">
          <Input
            aria-invalid={
              customAddressValue.length > 0 &&
              !isErc20Address(customAddressValue)
            }
            onChange={(e) => {
              const raw = e.target.value.trim();
              onChange(composeNodeId(venueKey, raw || CUSTOM_TOKEN_SENTINEL));
            }}
            placeholder="0x... ERC-20 contract address"
            value={customAddressValue}
          />
          <FieldDescription>
            Resolved on-chain via Multicall3 (symbol, decimals, Uniswap v3 hub
            quotes).
          </FieldDescription>
        </div>
      ) : null}
    </Field>
  );
};
