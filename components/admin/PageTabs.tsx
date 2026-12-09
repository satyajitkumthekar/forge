/**
 * PageTabs - the Admin page's top-level tabs (Clients, Library, Manage).
 * The same pill look as SegmentedControl, one size up, with an optional
 * count on a tab (people waiting for access on Manage).
 */

import React from 'react';

export interface PageTab<T extends string> {
  value: T;
  label: string;
  /** Shown as a small badge when above zero */
  count?: number;
  countLabel?: string;
}

interface PageTabsProps<T extends string> {
  tabs: PageTab<T>[];
  value: T;
  onChange: (value: T) => void;
}

export default function PageTabs<T extends string>({ tabs, value, onChange }: PageTabsProps<T>) {
  return (
    <div role="tablist" className="inline-flex rounded-full bg-paper-inset p-0.5 border border-line/70">
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(tab.value)}
            className={`min-h-[36px] px-4 rounded-full text-sm font-medium inline-flex items-center gap-1.5 transition duration-150 ease-spring active:scale-[0.97] ${
              selected ? 'bg-ink text-white shadow-card' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {tab.label}
            {!!tab.count && tab.count > 0 && (
              <span
                className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold tabular-nums inline-flex items-center justify-center animate-fade-in ${
                  selected ? 'bg-white text-ink' : 'bg-warn text-white'
                }`}
                aria-label={tab.countLabel}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
