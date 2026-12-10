/**
 * PageTabs - the Admin page's top-level tabs (Clients, Library, Manage).
 * The same light look as SegmentedControl (inset track, the chosen tab cream
 * with a hairline ring), with an optional count on a tab (people waiting for
 * access on Manage).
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
    <div role="tablist" className="inline-flex rounded-full bg-paper-inset p-[3px]">
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(tab.value)}
            className={`h-[30px] px-3.5 rounded-full text-[13px] font-medium inline-flex items-center gap-1.5 transition duration-150 ${
              selected ? 'bg-paper-raised text-ink ring-1 ring-line' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {tab.label}
            {!!tab.count && tab.count > 0 && (
              <span
                className="min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-medium tabular-nums inline-flex items-center justify-center animate-fade-in bg-warn-text text-white"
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
