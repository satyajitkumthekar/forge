/**
 * useSwipePages - swipe left or right to move between sections. Each tab
 * screen puts the returned ref on its root and says which section it is
 * showing; lib/swipe-engine.ts does the dragging and sliding, utils/swipe.ts
 * holds the rules.
 *
 * In the screen: data-swipe-content marks the part that moves between its
 * sections, data-swipe-header a header that stays stuck above it, and
 * data-own-place a section that opens where it wants to.
 */

import { useCallback, useRef } from 'react';
import { router } from 'expo-router';
import { useNavTabs } from '@/utils/tab-bar';
import { attachSwipe } from '@/lib/swipe-engine';
import { pageAfter, pageName, type SwipeHref, type SwipePage, type SwipeStep } from '@/utils/swipe';

interface Screen {
  node: HTMLElement;
  show: (view: string) => void;
}

/** The tab screens that are on the page (they stay mounted once visited) */
const screens = new Map<SwipeHref, Screen>();
/** A swipe to a screen that isn't there yet: it takes this up when it arrives */
let waiting: SwipePage | null = null;
/** How far down each section was, so it is found where it was left */
const places = new Map<string, number>();

const scrollerOf = (node: HTMLElement): HTMLElement | null => {
  let el = node.querySelector<HTMLElement>('[data-swipe-content]');
  while (el && el !== node && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
  return el;
};

export function useSwipePages(href: SwipeHref, view: string, show: (view: string) => void) {
  const tabs = useNavTabs();
  // Read at the moment of the swipe, so the listeners are added only once
  const now = useRef({ tabs, view, show });
  now.current = { tabs, view, show };
  const detach = useRef<(() => void) | null>(null);

  return useCallback(
    (node: HTMLElement | null) => {
      detach.current?.();
      detach.current = null;
      if (!node) return;

      screens.set(href, { node, show: (next) => now.current.show(next) });

      /** Another section of this screen: keep this one's place, open that one at its own */
      const turnTo = (next: string) => {
        const scroller = scrollerOf(node);
        if (scroller) places.set(`${href} ${now.current.view}`, scroller.scrollTop);
        now.current.show(next);
        requestAnimationFrame(() => {
          const after = scrollerOf(node);
          if (after && !node.querySelector('[data-own-place]')) after.scrollTop = places.get(`${href} ${next}`) ?? 0;
        });
      };

      const stop = attachSwipe(node, (step: SwipeStep) => {
        const hrefs = now.current.tabs.map((t) => t.href);
        const page = pageAfter(hrefs, href, now.current.view, step);
        if (!page) return null;
        const within = page.href === href;
        return {
          name: pageName(page),
          within,
          go: () => {
            if (within) return turnTo(page.view);
            const next = screens.get(page.href);
            if (next) next.show(page.view);
            else waiting = page;
            router.navigate(page.href === '/' ? '/(tabs)' : page.href);
          },
          arrive: () => (within ? node : (screens.get(page.href)?.node ?? null)),
        };
      });

      detach.current = () => {
        stop();
        if (screens.get(href)?.node === node) screens.delete(href);
      };

      if (waiting?.href === href) {
        const wanted = waiting.view;
        waiting = null;
        now.current.show(wanted);
      }
    },
    [href]
  );
}
