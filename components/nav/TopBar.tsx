/**
 * TopBar - on a wide screen (a laptop), the way between Track, Program and
 * Admin: the app's name, the pages as plain words, and whatever the page
 * puts on the right (Refresh, Settings). It stands in for the bottom tab
 * bar, which phones keep and wide screens hide (app/(tabs)/_layout.tsx).
 *
 * Draws nothing on a phone, and nothing when there is only one page and the
 * page has nothing to put on the right.
 */

import React from 'react';
import { Link, usePathname } from 'expo-router';
import { useNavTabs } from '@/utils/tab-bar';

export default function TopBar({ right }: { right?: React.ReactNode }) {
  const tabs = useNavTabs();
  const pathname = usePathname();
  if (tabs.length === 0 && !right) return null;

  return (
    <div className="hidden md:block shrink-0 border-b border-line bg-paper">
      <div className="flex items-center gap-[22px] h-[52px] px-7">
        <span className="text-sm font-semibold tracking-[-0.01em] text-ink whitespace-nowrap">Superhuman Lab</span>
        <nav className="flex items-center gap-1" aria-label="Pages">
          {tabs.map((tab) => {
            const current = tab.href === '/' ? pathname === '/' : pathname.startsWith(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={current ? 'page' : undefined}
                className={`h-9 px-2 inline-flex items-center rounded-ctrl text-[13px] transition-colors duration-150 ${
                  current ? 'font-medium text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
        {right && <div className="ml-auto -mr-3 flex items-center gap-1">{right}</div>}
      </div>
    </div>
  );
}
