import { cn } from "@route-kit/ui/lib/utils";
import { useId } from "react";

interface BrandIconProps {
  className?: string;
  variant?: "mark" | "app";
}

export const BrandIcon = ({ className, variant = "mark" }: BrandIconProps) => {
  const idPrefix = useId();

  if (variant === "app") {
    const bgId = `${idPrefix}-bg`;
    const glowId = `${idPrefix}-glow`;
    const rimId = `${idPrefix}-rim`;
    const routeId = `${idPrefix}-route`;

    return (
      <svg
        aria-hidden="true"
        className={cn("size-8", className)}
        fill="none"
        viewBox="0 0 32 32"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient
            gradientUnits="userSpaceOnUse"
            id={bgId}
            x1="0"
            x2="32"
            y1="0"
            y2="32"
          >
            <stop offset="0%" stopColor="#1e1e21" />
            <stop offset="100%" stopColor="#0c0c0e" />
          </linearGradient>
          <radialGradient
            cx="23.5"
            cy="8.5"
            gradientUnits="userSpaceOnUse"
            id={glowId}
            r="11.5"
          >
            <stop offset="0%" stopColor="#34d399" stopOpacity="0.34" />
            <stop offset="45%" stopColor="#34d399" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
          </radialGradient>
          <linearGradient
            gradientUnits="userSpaceOnUse"
            id={rimId}
            x1="16"
            x2="16"
            y1="0"
            y2="32"
          >
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.04" />
          </linearGradient>
          <linearGradient
            gradientUnits="userSpaceOnUse"
            id={routeId}
            x1="8.5"
            x2="23.5"
            y1="22"
            y2="8.5"
          >
            <stop offset="0%" stopColor="#fafafa" />
            <stop offset="62%" stopColor="#fafafa" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
        </defs>
        <rect fill={`url(#${bgId})`} height="32" rx="8" width="32" />
        <rect fill={`url(#${glowId})`} height="32" rx="8" width="32" />
        <rect
          height="31"
          rx="7.5"
          stroke={`url(#${rimId})`}
          width="31"
          x="0.5"
          y="0.5"
        />
        <path
          d="M12.2 23.5H18C21.038 23.5 23.5 21.038 23.5 18V12.4"
          stroke="#fafafa"
          strokeLinecap="round"
          strokeOpacity="0.2"
          strokeWidth="2.1"
        />
        <path
          d="M8.5 19.8V14C8.5 10.962 10.962 8.5 14 8.5H19.6"
          stroke={`url(#${routeId})`}
          strokeLinecap="round"
          strokeWidth="2.8"
        />
        <circle
          cx="8.5"
          cy="23.5"
          r="2.75"
          stroke="#fafafa"
          strokeWidth="2.2"
        />
        <circle cx="23.5" cy="8.5" fill="#34d399" r="3" />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      className={cn("text-foreground size-4", className)}
      fill="none"
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M9 18.25H13.75C16.235 18.25 18.25 16.235 18.25 13.75V9.15"
        stroke="currentColor"
        strokeLinecap="round"
        strokeOpacity="0.24"
        strokeWidth="1.8"
      />
      <path
        d="M5.75 15V10.25C5.75 7.765 7.765 5.75 10.25 5.75H14.85"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2.25"
      />
      <circle
        cx="5.75"
        cy="18.25"
        r="2.15"
        stroke="currentColor"
        strokeWidth="1.85"
      />
      <circle
        className="fill-emerald-500 dark:fill-emerald-400"
        cx="18.25"
        cy="5.75"
        r="2.4"
      />
    </svg>
  );
};
