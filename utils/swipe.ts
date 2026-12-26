/**
 * Swiping between sections on a touch screen. The whole app is one strip:
 * Track, then Program's Day, Week and Progress, then Admin's Clients,
 * Library and Manage. A swipe to the left goes one page on, a swipe to the
 * right one page back. Only the pages this person has in the bar are in it.
 *
 * Pure sums and rules only; lib/swipe-engine.ts moves things under the finger.
 */

export type SwipeHref = '/' | '/train' | '/analytics';

export interface SwipePage {
  href: SwipeHref;
  /** The section inside the page; '' for a page with only one */
  view: string;
}

/** 1 goes one page on (finger moves left), -1 one page back */
export type SwipeStep = 1 | -1;

export const PAGE_VIEWS: Record<SwipeHref, readonly string[]> = {
  '/': [''],
  '/train': ['day', 'calendar', 'progress'],
  '/analytics': ['clients', 'library', 'manage'],
};

/** What a page is called while it is being swiped to */
export const pageName = (page: SwipePage): string =>
  page.view ? page.view[0].toUpperCase() + page.view.slice(1) : 'Track';

/** A finger moves this far before we decide whether it is swiping or scrolling */
export const AXIS_SLOP = 8;
/** and it is a swipe only if it is this many times further sideways than up or down */
export const FLATNESS = 1.2;
/** A finger that drifted no further than this was tapping: the tap still counts */
export const TAP_DRIFT = 16;
/** A touch starting this close to a side belongs to the phone's own "back" */
export const EDGE = 24;
/** A flick: this fast (pixels a millisecond) and at least this far */
export const FLICK_SPEED = 0.4;
export const FLICK_DISTANCE = 30;
/** Only the finger's last moments say how fast it left */
export const SPEED_WINDOW_MS = 90;

export const atEdge = (x: number, width: number): boolean => x < EDGE || x > width - EDGE;

/** Which way a finger has set off: null until it has moved far enough to tell */
export function axisOf(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) * FLATNESS ? 'x' : 'y';
}

/** How far to drag before letting go changes page ("locks in") */
export const lockDistance = (width: number): number => Math.min(width * 0.3, 140);

/** Speed over the last moments of the drag, signed like the movement */
export function fingerSpeed(samples: { x: number; at: number }[], now: number): number {
  const recent = samples.filter((s) => now - s.at <= SPEED_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  return last.at > first.at ? (last.x - first.x) / (last.at - first.at) : 0;
}

/** Whether letting go here changes page: dragged far enough, or flicked */
export function commits({ dx, speed, width }: { dx: number; speed: number; width: number }): boolean {
  if (dx === 0) return false;
  const onward = speed * Math.sign(dx);
  // Flicked back the way it came: the finger changed its mind
  if (onward <= -FLICK_SPEED) return false;
  if (Math.abs(dx) >= lockDistance(width)) return true;
  return onward >= FLICK_SPEED && Math.abs(dx) >= FLICK_DISTANCE;
}

/** Past the last page the drag gets heavier the further it goes, as on a phone */
export function rubberBand(distance: number, width: number): number {
  const pull = Math.abs(distance);
  return Math.sign(distance) * (1 - 1 / ((pull * 0.55) / width + 1)) * width * 0.5;
}

/** How long the rest of the slide takes: faster for a faster finger */
export function settleMs(remaining: number, speed: number): number {
  return Math.round(Math.min(300, Math.max(170, remaining / Math.max(Math.abs(speed), 1.2))));
}

/** The neighbouring page in the strip, or null at either end */
export function pageAfter(hrefs: readonly SwipeHref[], href: SwipeHref, view: string, step: SwipeStep): SwipePage | null {
  const strip: SwipePage[] = hrefs.flatMap((h) => PAGE_VIEWS[h].map((v) => ({ href: h, view: v })));
  const at = strip.findIndex((p) => p.href === href && p.view === view);
  if (at < 0) return null;
  return strip[at + step] ?? null;
}

/**
 * A sideways scrolling area (the client grid, a row of chips) keeps the finger
 * while it can still scroll that way; at its end the swipe changes page.
 */
export function scrollerKeeps(scroller: { scrollLeft: number; scrollWidth: number; clientWidth: number }, step: SwipeStep): boolean {
  const room = scroller.scrollWidth - scroller.clientWidth;
  if (room <= 1) return false;
  return step === 1 ? scroller.scrollLeft < room - 1 : scroller.scrollLeft > 1;
}
