/**
 * useSwipePages - swipe left or right to move between sections (the rules
 * are in utils/swipe.ts). Each tab screen puts the returned ref on its root
 * and says which section it is showing.
 *
 * Native listeners, not React's: sheets, dialogs and the workout logger are
 * portaled to <body>, so a swipe inside them never reaches the page under
 * them. Touch only: a mouse or trackpad does nothing here.
 */

import { useCallback, useRef } from 'react';
import { router } from 'expo-router';
import { useNavTabs } from '@/utils/tab-bar';
import { pageAfter, scrollerKeeps, swipeStep, type SwipeHref, type SwipePage, type SwipeStep } from '@/utils/swipe';

interface Screen {
  node: HTMLElement;
  show: (view: string) => void;
}

/** The tab screens that are on the page (they stay mounted once visited) */
const screens = new Map<SwipeHref, Screen>();
/** A swipe to a screen that isn't there yet: it takes this up when it arrives */
let waiting: (SwipePage & { step: SwipeStep }) | null = null;

/** The new page comes in from the side the finger was heading away from */
function slideIn(node: HTMLElement, step: SwipeStep) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // After the new section has been drawn
  requestAnimationFrame(() => {
    const part = node.querySelector<HTMLElement>('[data-swipe-content]') ?? node;
    part.animate?.(
      [
        { transform: `translateX(${step * 40}px)`, opacity: 0.3 },
        { transform: 'translateX(0)', opacity: 1 },
      ],
      { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  });
}

/** Whether what's under the finger wants the swipe for itself */
function blocked(target: EventTarget | null, root: HTMLElement): { always: boolean; scrollers: HTMLElement[] } {
  const scrollers: HTMLElement[] = [];
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    // Typing, charts read by dragging, and anything floating over the page
    if (el.matches('input, textarea, select, [contenteditable="true"], [data-no-swipe], [role="dialog"], [role="slider"]')) {
      return { always: true, scrollers };
    }
    const style = getComputedStyle(el);
    if (style.position === 'fixed') return { always: true, scrollers };
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(style.overflowX)) scrollers.push(el);
  }
  return { always: false, scrollers };
}

export function useSwipePages(href: SwipeHref, view: string, show: (view: string) => void) {
  const tabs = useNavTabs();
  // Read at the moment of the swipe, so the listeners are added only once
  const now = useRef({ tabs, view, show });
  now.current = { tabs, view, show };
  const cleanup = useRef<(() => void) | null>(null);

  const ref = useCallback(
    (node: HTMLElement | null) => {
      cleanup.current?.();
      cleanup.current = null;
      if (!node) return;

      screens.set(href, { node, show: (next) => now.current.show(next) });

      let start: { x: number; y: number; at: number; scrollers: { el: HTMLElement; left: number }[] } | null = null;

      const onStart = (e: TouchEvent) => {
        start = null;
        if (e.touches.length !== 1) return;
        const under = blocked(e.target, node);
        if (under.always) return;
        const touch = e.touches[0];
        start = {
          x: touch.clientX,
          y: touch.clientY,
          at: Date.now(),
          // Where each sideways area stood before this swipe moved it
          scrollers: under.scrollers.map((el) => ({ el, left: el.scrollLeft })),
        };
      };

      // A second finger is a pinch, not a swipe
      const onMove = (e: TouchEvent) => {
        if (e.touches.length > 1) start = null;
      };

      const onCancel = () => {
        start = null;
      };

      const onEnd = (e: TouchEvent) => {
        const from = start;
        start = null;
        const touch = e.changedTouches[0];
        if (!from || !touch) return;
        const step = swipeStep({
          dx: touch.clientX - from.x,
          dy: touch.clientY - from.y,
          ms: Date.now() - from.at,
          startX: from.x,
          width: window.innerWidth,
        });
        if (!step) return;
        const kept = from.scrollers.some(({ el, left }) =>
          scrollerKeeps({ scrollLeft: left, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }, step)
        );
        if (kept) return;
        // Dragging to select words is not a swipe
        if (window.getSelection()?.toString()) return;

        const hrefs = now.current.tabs.map((t) => t.href);
        const page = pageAfter(hrefs, href, now.current.view, step);
        if (!page) return;

        if (page.href === href) {
          now.current.show(page.view);
          slideIn(node, step);
          return;
        }
        const next = screens.get(page.href);
        if (next) {
          next.show(page.view);
          slideIn(next.node, step);
        } else {
          waiting = { ...page, step };
        }
        router.navigate(page.href === '/' ? '/(tabs)' : page.href);
      };

      const passive = { passive: true } as const;
      node.addEventListener('touchstart', onStart, passive);
      node.addEventListener('touchmove', onMove, passive);
      node.addEventListener('touchend', onEnd, passive);
      node.addEventListener('touchcancel', onCancel, passive);
      cleanup.current = () => {
        node.removeEventListener('touchstart', onStart);
        node.removeEventListener('touchmove', onMove);
        node.removeEventListener('touchend', onEnd);
        node.removeEventListener('touchcancel', onCancel);
        if (screens.get(href)?.node === node) screens.delete(href);
      };

      if (waiting?.href === href) {
        const { view: wanted, step } = waiting;
        waiting = null;
        now.current.show(wanted);
        slideIn(node, step);
      }
    },
    [href]
  );

  return ref;
}
