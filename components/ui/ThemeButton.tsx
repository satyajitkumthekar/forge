/**
 * ThemeButton - the sun and moon on the home screen. It shows where a tap
 * goes: a moon while the app is light, a sun while it is dark. The same
 * setting as the Dark mode switch in Settings (lib/theme.ts).
 */

import React from 'react';
import { setTheme, useTheme } from '@/lib/theme';

export default function ThemeButton() {
  const dark = useTheme() === 'dark';
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:text-ink-soft active:opacity-70 transition duration-150"
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        {dark ? (
          <>
            <circle cx="12" cy="12" r="4" strokeWidth={1.6} />
            <path
              strokeLinecap="round"
              strokeWidth={1.6}
              d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.28 5.28l1.42 1.42M17.3 17.3l1.42 1.42M5.28 18.72l1.42-1.42M17.3 6.7l1.42-1.42"
            />
          </>
        ) : (
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M20.5 14.2A8.5 8.5 0 119.8 3.5a6.8 6.8 0 0010.7 10.7z" />
        )}
      </svg>
    </button>
  );
}
