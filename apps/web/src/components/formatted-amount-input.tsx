import { cn } from "@route-kit/ui/lib/utils";
import { useRef } from "react";

const SANITIZE_AMOUNT_REGEX = /[^0-9.]/gu;
const THOUSANDS_REGEX = /\B(?=(?:\d{3})+(?!\d))/gu;
const NUMERIC_CHAR_REGEX = /[0-9.]/u;

export const sanitizeNumericInput = (raw: string): string => {
  const cleaned = raw.replaceAll(SANITIZE_AMOUNT_REGEX, "");
  const firstDot = cleaned.indexOf(".");
  if (firstDot === -1) {
    return cleaned;
  }
  return (
    cleaned.slice(0, firstDot + 1) +
    cleaned.slice(firstDot + 1).replaceAll(".", "")
  );
};

export const formatInputWithCommas = (raw: string): string => {
  if (!raw) {
    return "";
  }
  const dotIndex = raw.indexOf(".");
  if (dotIndex === -1) {
    return raw.replaceAll(THOUSANDS_REGEX, ",");
  }
  const intPart = raw.slice(0, dotIndex).replaceAll(THOUSANDS_REGEX, ",");
  const fracPart = raw.slice(dotIndex);
  return `${intPart}${fracPart}`;
};

const countNumericChars = (text: string): number => {
  let count = 0;
  for (const ch of text) {
    if (NUMERIC_CHAR_REGEX.test(ch)) {
      count += 1;
    }
  }
  return count;
};

const findCaretIndexForNumericCount = (
  formatted: string,
  targetCount: number
): number => {
  if (targetCount <= 0) {
    return 0;
  }
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    const ch = formatted[i];
    if (ch && NUMERIC_CHAR_REGEX.test(ch)) {
      seen += 1;
      if (seen === targetCount) {
        return i + 1;
      }
    }
  }
  return formatted.length;
};

interface FormattedAmountInputProps {
  id: string;
  ariaLabel: string;
  value: string;
  onChange: (nextRaw: string) => void;
  placeholder?: string;
  className?: string;
}

export const FormattedAmountInput = ({
  id,
  ariaLabel,
  value,
  onChange,
  placeholder = "0",
  className,
}: FormattedAmountInputProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const formattedValue = formatInputWithCommas(value);

  const scheduleCaretRestore = (
    nextFormatted: string,
    numericCount: number
  ) => {
    const nextPos = findCaretIndexForNumericCount(nextFormatted, numericCount);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el && document.activeElement === el) {
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawTyped = e.target.value;
    const caret = e.target.selectionStart ?? rawTyped.length;
    const numericBeforeCaret = countNumericChars(rawTyped.slice(0, caret));
    const nextRaw = sanitizeNumericInput(rawTyped);
    const nextFormatted = formatInputWithCommas(nextRaw);

    onChange(nextRaw);
    scheduleCaretRestore(nextFormatted, numericBeforeCaret);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === null || end === null || start !== end) {
      return;
    }

    if (
      e.key === "Backspace" &&
      start >= 2 &&
      formattedValue[start - 1] === ","
    ) {
      e.preventDefault();
      const withoutDigit =
        formattedValue.slice(0, start - 2) + formattedValue.slice(start);
      const nextRaw = sanitizeNumericInput(withoutDigit);
      const nextFormatted = formatInputWithCommas(nextRaw);
      const numericBefore = countNumericChars(
        formattedValue.slice(0, start - 2)
      );
      onChange(nextRaw);
      scheduleCaretRestore(nextFormatted, numericBefore);
      return;
    }

    if (
      e.key === "Delete" &&
      start + 1 < formattedValue.length &&
      formattedValue[start] === ","
    ) {
      e.preventDefault();
      const withoutDigit =
        formattedValue.slice(0, start) + formattedValue.slice(start + 2);
      const nextRaw = sanitizeNumericInput(withoutDigit);
      const nextFormatted = formatInputWithCommas(nextRaw);
      const numericBefore = countNumericChars(formattedValue.slice(0, start));
      onChange(nextRaw);
      scheduleCaretRestore(nextFormatted, numericBefore);
    }
  };

  return (
    <input
      aria-label={ariaLabel}
      autoComplete="off"
      className={cn(
        "text-foreground placeholder:text-subtle-foreground w-full min-w-0 bg-transparent text-[34px] leading-none font-medium tracking-tight tabular-nums outline-none sm:text-[40px]",
        className
      )}
      id={id}
      inputMode="decimal"
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      placeholder={placeholder}
      ref={inputRef}
      type="text"
      value={formattedValue}
    />
  );
};
