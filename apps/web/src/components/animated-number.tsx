import NumberFlow from "@number-flow/react";
import type { Format } from "@number-flow/react";
import { cn } from "@route-kit/ui/lib/utils";

const TRANSFORM_TIMING: EffectTiming = {
  duration: 460,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

const SPIN_TIMING: EffectTiming = {
  duration: 460,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

const OPACITY_TIMING: EffectTiming = {
  duration: 220,
  easing: "ease-out",
};

const resolveAmountFormat = (num: number, asset?: string): Format => {
  const upper = asset?.toUpperCase() ?? "";
  if (upper === "IRT") {
    return { maximumFractionDigits: 0 };
  }
  if (upper === "USD" || upper === "EUR") {
    return { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  }
  if (upper === "USDT" || upper === "USDC") {
    return { maximumFractionDigits: Math.abs(num) >= 1 ? 2 : 4 };
  }
  const abs = Math.abs(num);
  if (abs >= 100) {
    return { maximumFractionDigits: 3 };
  }
  if (abs >= 1) {
    return { maximumFractionDigits: 4 };
  }
  if (abs >= 0.001) {
    return { maximumFractionDigits: 6 };
  }
  return { maximumSignificantDigits: 4 };
};

interface AnimatedAmountProps {
  value: string | number;
  asset?: string;
  prefix?: string;
  suffix?: string;
  className?: string;
}

export const AnimatedAmount = ({
  value,
  asset,
  prefix,
  suffix,
  className,
}: AnimatedAmountProps) => {
  const num = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(num) || (num !== 0 && Math.abs(num) < 1e-6)) {
    return (
      <span className={cn("tabular-nums", className)}>
        {prefix}
        {String(value)}
        {suffix}
      </span>
    );
  }

  return (
    <NumberFlow
      className={cn("tabular-nums", className)}
      format={resolveAmountFormat(num, asset)}
      locales="en-US"
      opacityTiming={OPACITY_TIMING}
      prefix={prefix}
      spinTiming={SPIN_TIMING}
      suffix={suffix}
      transformTiming={TRANSFORM_TIMING}
      value={num}
      willChange
    />
  );
};

interface AnimatedPercentProps {
  value: string | number;
  className?: string;
}

export const AnimatedPercent = ({ value, className }: AnimatedPercentProps) => {
  const num = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(num)) {
    return <span className={cn("tabular-nums", className)}>{value}%</span>;
  }

  return (
    <NumberFlow
      className={cn("tabular-nums", className)}
      format={{ maximumFractionDigits: 2 }}
      locales="en-US"
      opacityTiming={OPACITY_TIMING}
      spinTiming={SPIN_TIMING}
      suffix="%"
      transformTiming={TRANSFORM_TIMING}
      value={num}
      willChange
    />
  );
};

interface AnimatedRateProps {
  value: string | number;
  className?: string;
}

export const AnimatedRate = ({ value, className }: AnimatedRateProps) => {
  const num = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(num) || (num !== 0 && Math.abs(num) < 1e-5)) {
    return (
      <span className={cn("tabular-nums", className)}>{String(value)}</span>
    );
  }

  const abs = Math.abs(num);
  let format: Format = { maximumSignificantDigits: 5 };
  if (abs >= 1000) {
    format = { maximumFractionDigits: 2 };
  } else if (abs >= 1) {
    format = { maximumFractionDigits: 4 };
  }

  return (
    <NumberFlow
      className={cn("tabular-nums", className)}
      format={format}
      locales="en-US"
      opacityTiming={OPACITY_TIMING}
      spinTiming={SPIN_TIMING}
      transformTiming={TRANSFORM_TIMING}
      value={num}
      willChange
    />
  );
};
