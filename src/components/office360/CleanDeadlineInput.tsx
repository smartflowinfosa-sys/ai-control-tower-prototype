"use client";

import React, { useRef, type CSSProperties } from "react";
import { Calendar, X } from "lucide-react";
import { toEnglishDigits } from "@/lib/telegramLinking";

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: "lining-nums tabular-nums",
  direction: "ltr",
};

interface CleanDeadlineInputProps {
  value: string;
  onChange: (nextVal: string) => void;
  disabled?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

/**
 * Custom RTL-safe Deadline date picker that displays crisp `YYYY-MM-DD`
 * text (or `"YYYY-MM-DD"` placeholder) while opening the native browser
 * calendar popup cleanly without ever exposing `يوم/شهر/سنة`.
 */
export default function CleanDeadlineInput({
  value,
  onChange,
  disabled = false,
  compact = false,
  ariaLabel = "Deadline",
}: CleanDeadlineInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const formatted = value ? toEnglishDigits(value) : "";

  const openPicker = () => {
    if (disabled) return;
    try {
      inputRef.current?.showPicker?.();
    } catch {
      // Fallback: browser still opens on click via native overlay input
    }
  };

  return (
    <div
      dir="ltr"
      className={`relative flex items-center justify-between gap-2 w-full rounded-xl bg-black/45 border border-white/15 focus-within:border-cyan-400/60 transition-colors ${
        compact ? "px-2.5 py-2 text-xs" : "px-3 py-2.5 text-xs sm:text-sm"
      } ${disabled ? "opacity-60 pointer-events-none" : "cursor-pointer"}`}
    >
      <div className="flex items-center gap-2 min-w-0 pointer-events-none">
        <Calendar size={14} className="text-cyan-300/80 shrink-0" />
        <span
          style={englishNumericStyle}
          className={`font-mono truncate ${
            formatted ? "text-white font-semibold" : "text-slate-400"
          }`}
        >
          {formatted || "YYYY-MM-DD"}
        </span>
      </div>

      {/* Native invisible date input handles picker cleanly without showing locale mask */}
      <input
        ref={inputRef}
        type="date"
        lang="en"
        dir="ltr"
        disabled={disabled}
        aria-label={ariaLabel}
        value={formatted}
        onClick={openPicker}
        onChange={(e) => onChange(toEnglishDigits(e.target.value))}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 [color-scheme:dark]"
      />

      {formatted && !disabled && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onChange("");
          }}
          title="مسح التاريخ"
          aria-label="مسح التاريخ"
          className="relative z-20 p-0.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}
