import { type ReactNode } from "react";

// 分段控件：选项等宽，选中块用 transform 滑动（不引入动效库）
interface Option<T extends string> {
  value: T;
  label: ReactNode;
}

interface Props<T extends string> {
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
}

export function Segmented<T extends string>({ options, value, onChange, ariaLabel }: Props<T>) {
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="rounded-control bg-muted p-[3px] text-[13px]"
    >
      <div className="relative grid auto-cols-fr grid-flow-col">
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 rounded-[9px] bg-surface shadow-card transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ width: `${100 / options.length}%`, transform: `translateX(${index * 100}%)` }}
        />
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(option.value)}
              className={`relative rounded-[9px] px-3 py-[7px] whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                active ? "font-semibold text-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
