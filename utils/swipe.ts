/**
 * Swiping between sections on a touch screen. The whole app is one strip:
 * Track, then Program's Day, Week and Progress, then Admin's Clients,
 * Library and Manage. A swipe to the left goes one page on, a swipe to the
 * right one page back. Only the pages this person has in the bar are in it.
 *
 * Pure sums and rules only; lib/swipe-pages.ts listens to the finger.
 */

export type SwipeHref = '/' | '/train' | '/analytics';

export interface SwipePage {
  href: SwipeHref;
  /** The section inside the page; '' for a page with only one */
  view: string;
}

/** 1 goes one page on (finger moved left), -1 one page back */
export type SwipeStep = 1 | -1;

export const PAGE_VIEWS: Record<SwipeHref, readonly string[]> = {
  '/': [''],
  '/train': ['day', 'week', 'progress'],
  '/analytics': ['clients', 'library', 'manage'],
};

/** A finger must travel this far sideways */
export const MIN_DISTANCE = 60;
/** and this many times further sideways than up or down */
export const FLATNESS = 1.6;
/** in no longer than this: a slow drag is someone reading, not swiping */
export const MAX_MS = 700;
/** A touch starting this close to a side belongs to the phone's own "back" */
export const EDGE = 24;

/** What a finger's path means: one page on, one back, or nothing */
export function swipeStep(gesture: { dx: number; dy: number; ms: number; startX: number; width: number }): SwipeStep | 0 {
  const { dx, dy, ms, startX, width } = gesture;
  if (startX < EDGE || startX > width - EDGE) return 0;
  if (ms > MAX_MS) return 0;
  if (Math.abs(dx) < MIN_DISTANCE || Math.abs(dx) < Math.abs(dy) * FLATNESS) return 0;
  return dx < 0 ? 1 : -1;
}

/** The neighbouring page in the strip, or null at either end */
export function pageAfter(hrefs: readonly SwipeHref[], href: SwipeHref, view: string, step: SwipeStep): SwipePage | null {
  const strip: SwipePage[] = hrefs.flatMap((h) => PAGE_VIEWS[h].map((v) => ({ href: h, view: v })));
  const at = strip.findIndex((p) => p.href === href && p.view === view);
  if (at < 0) return null;
  return strip[at + step] ?? null;
}

/**
 * A sideways scrolling area (the client grid, a row of chips) keeps the swipe
 * while it can still scroll that way; at its end the swipe changes page.
 */
export function scrollerKeeps(scroller: { scrollLeft: number; scrollWidth: number; clientWidth: number }, step: SwipeStep): boolean {
  const room = scroller.scrollWidth - scroller.clientWidth;
  if (room <= 1) return false;
  return step === 1 ? scroller.scrollLeft < room - 1 : scroller.scrollLeft > 1;
}
