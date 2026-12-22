/**
 * Light or dark: the sun and moon on the home screen (ThemeButton), and the
 * Dark mode switch in Settings.
 *
 * Off until the person turns it on, and kept on the device it was turned on
 * for (like brightness, a phone and a laptop can differ). The look is one
 * mark on the html tag, data-theme="dark": every colour class follows it by
 * itself (tailwind.config.js). The mark goes on before the first paint, by
 * THEME_BOOT_SCRIPT in app/+html.tsx, so a dark app never opens with a white
 * flash.
 *
 * It has its own storage key, outside the per-person cache, because that
 * script runs before anyone is known to be signed in, and signing out should
 * not turn the lights on.
 */

import { useSyncExternalStore } from 'react';
import { tokens, type ThemeColors } from './design-tokens';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'forge-theme';
const PAGE_COLOR: Record<Theme, string> = {
  light: tokens.colors.paper.DEFAULT,
  dark: tokens.darkColors.paper.DEFAULT,
};

/** Runs in the page's head, before anything is drawn */
export const THEME_BOOT_SCRIPT = `try{if(localStorage.getItem('${STORAGE_KEY}')==='dark'){document.documentElement.setAttribute('data-theme','dark');var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','${PAGE_COLOR.dark}')}}catch(e){}`;

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const readTheme = (): Theme => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

export function setTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'dark') root.setAttribute('data-theme', 'dark');
  else root.removeAttribute('data-theme');
  // The phone's own bar above the app matches the page
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', PAGE_COLOR[theme]);
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage is blocked (some private windows): the look holds until reload
  }
  listeners.forEach((listener) => listener());
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, readTheme, () => 'light');
}

/** Raw colour values for the look that is on, for code that can't use classes */
export function useThemeColors(): ThemeColors {
  return useTheme() === 'dark' ? tokens.darkColors : tokens.colors;
}
