/**
 * Hold and drag: hold a finger on something for a moment and it lifts, then
 * follows the finger to another day. A mouse lifts it by pressing and moving.
 * Near the top or bottom edge the page scrolls by itself, so a day further
 * away can be reached. A short touch stays a tap, and a finger that moves
 * before it lifts is scrolling or swiping as always.
 *
 * What can be lifted carries data-hold (its id), a day it can go to data-day
 * (its date). No React in here: the page is told what is up and over which
 * day, and where it was put down.
 *
 * Native listeners on purpose: a touch can only be kept from scrolling the
 * page by a listener that is not passive, and React's are.
 */

import { tick } from '@/lib/swipe-engine';

/** A finger that stays this long lifts it */
const HOLD_MS = 320;
/** Moving this far first was a scroll or a swipe (the same distance as in utils/swipe.ts) */
const TOUCH_SLOP = 8;
const MOUSE_SLOP = 5;
/** This close to an edge the page scrolls, faster the closer (once moved towards it) */
const EDGE_ZONE = 72;
const EDGE_SPEED = 13;
/** Room around the words of what is up, and between it and the side of the screen */
const GHOST_PAD = 10;
const EDGE_GAP = 4;

interface HoldDragEvents {
  /** What is up and the day it is over; nulls once it is down */
  onHold: (id: string | null, day: string | null) => void;
  onDrop: (id: string, day: string) => void;
}

/** The scrolling area something sits in */
export const scrollerOf = (el: HTMLElement | null): HTMLElement | null => {
  let at = el;
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
  return at;
};

export function attachHoldDrag(root: HTMLElement, { onHold, onDrop }: HoldDragEvents): () => void {
  let press: { el: HTMLElement; x: number; y: number; timer: number } | null = null;
  let held: {
    id: string;
    ghost: HTMLElement;
    /** Where the ghost sat as it lifted */
    left: number;
    width: number;
    x: number;
    y: number;
    toX: number;
    toY: number;
    day: string | null;
    frame: number;
  } | null = null;
  /** The click a mouse makes as it lets go is not a tap */
  let dropped = false;

  const letGo = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };

  /** The day at this point: the one it is on, else the nearest */
  const dayAt = (x: number, y: number): string | null => {
    let best: string | null = null;
    let gap = Infinity;
    root.querySelectorAll<HTMLElement>('[data-day]').forEach((el) => {
      const box = el.getBoundingClientRect();
      const away = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
      if (away < gap) {
        gap = away;
        best = el.dataset.day ?? null;
      }
    });
    return best;
  };

  const place = () => {
    const h = held;
    if (!h) return;
    // It stays on the screen, also when the finger is at its side
    const left = Math.max(EDGE_GAP, Math.min(h.left + h.toX - h.x, window.innerWidth - h.width - EDGE_GAP));
    h.ghost.style.transform = `translate3d(${left - h.left}px, ${h.toY - h.y}px, 0)`;
    const day = dayAt(h.toX, h.toY);
    if (day === h.day) return;
    h.day = day;
    onHold(h.id, day);
  };

  const lift = () => {
    const p = press;
    letGo();
    const id = p?.el.dataset.hold;
    if (!p || !id) return;
    const box = p.el.getBoundingClientRect();
    const looks = getComputedStyle(p.el);
    // As wide as a day at most. One that fills the page lifts under the finger.
    const width = Math.min(box.width + 2 * GHOST_PAD, root.clientWidth / 2);
    const spare = box.width + 2 * GHOST_PAD - width;
    const left = box.left - GHOST_PAD + Math.max(0, Math.min(p.x - box.left - width / 2, spare));
    const ghost = p.el.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('data-hold');
    ghost.setAttribute('data-held', '');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    Object.assign(ghost.style, {
      position: 'fixed',
      left: `${left}px`,
      top: `${box.top - 4}px`,
      width: `${width}px`,
      minHeight: '0',
      padding: `8px ${GHOST_PAD}px`,
      margin: '0',
      zIndex: '45',
      pointerEvents: 'none',
      color: looks.color,
      fontFamily: looks.fontFamily,
      background: 'rgb(var(--c-paper-raised))',
      borderRadius: '10px',
      boxShadow: 'var(--shadow-overlay)',
    });
    document.body.appendChild(ghost);
    held = { id, ghost, left, width, x: p.x, y: p.y, toX: p.x, toY: p.y, day: null, frame: 0 };
    tick();
    place();

    const scroller = scrollerOf(root);
    const drift = () => {
      const h = held;
      if (!h) return;
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        const up = box.top + EDGE_ZONE - h.toY;
        const down = h.toY - (box.bottom - EDGE_ZONE);
        // Something lifted near an edge stays put until it is taken that way
        const taken = h.toY - h.y;
        const push = up > 0 && taken < -TOUCH_SLOP ? -Math.min(1, up / EDGE_ZONE) : down > 0 && taken > TOUCH_SLOP ? Math.min(1, down / EDGE_ZONE) : 0;
        if (push) {
          const was = scroller.scrollTop;
          scroller.scrollTop = was + Math.round(push * EDGE_SPEED);
          if (scroller.scrollTop !== was) place();
        }
      }
      h.frame = requestAnimationFrame(drift);
    };
    held.frame = requestAnimationFrame(drift);
  };

  const putDown = (keep: boolean) => {
    const h = held;
    held = null;
    if (!h) return;
    cancelAnimationFrame(h.frame);
    h.ghost.remove();
    onHold(null, null);
    if (keep && h.day) onDrop(h.id, h.day);
  };

  const begin = (target: EventTarget | null, x: number, y: number) => {
    letGo();
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-hold]') : null;
    if (el && root.contains(el)) press = { el, x, y, timer: window.setTimeout(lift, HOLD_MS) };
  };
  const follow = (x: number, y: number) => {
    if (!held) return;
    held.toX = x;
    held.toY = y;
    place();
  };
  const strayed = (x: number, y: number, slop: number) => !!press && Math.hypot(x - press.x, y - press.y) >= slop;

  const onTouchStart = (e: TouchEvent) => {
    // A second finger is a pinch: whatever is up goes back
    if (e.touches.length !== 1) {
      letGo();
      putDown(false);
      return;
    }
    begin(e.target, e.touches[0].clientX, e.touches[0].clientY);
  };
  const onTouchMove = (e: TouchEvent) => {
    const { clientX, clientY } = e.touches[0];
    if (held) {
      // Ours: the page neither scrolls nor swipes to the next section
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      follow(clientX, clientY);
    } else if (strayed(clientX, clientY, TOUCH_SLOP)) letGo();
  };
  const onTouchEnd = (e: TouchEvent) => {
    letGo();
    if (!held) return;
    // No click: it was held, not tapped
    if (e.cancelable) e.preventDefault();
    putDown(true);
  };
  const onTouchCancel = () => {
    letGo();
    putDown(false);
  };

  const onMouseMove = (e: MouseEvent) => {
    if (strayed(e.clientX, e.clientY, MOUSE_SLOP)) lift();
    follow(e.clientX, e.clientY);
  };
  const onMouseUp = () => {
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    letGo();
    if (!held) return;
    dropped = true;
    window.setTimeout(() => (dropped = false), 0);
    putDown(true);
  };
  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    begin(e.target, e.clientX, e.clientY);
    if (!press) return;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };
  const onClick = (e: MouseEvent) => {
    if (!dropped) return;
    e.preventDefault();
    e.stopPropagation();
  };
  // The phone's own long press menu must not open over it
  const onMenu = (e: Event) => {
    if (press || held) e.preventDefault();
  };

  root.addEventListener('touchstart', onTouchStart, { passive: true });
  root.addEventListener('touchmove', onTouchMove, { passive: false });
  root.addEventListener('touchend', onTouchEnd);
  root.addEventListener('touchcancel', onTouchCancel);
  root.addEventListener('mousedown', onMouseDown);
  root.addEventListener('click', onClick, true);
  root.addEventListener('contextmenu', onMenu);

  return () => {
    letGo();
    putDown(false);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    root.removeEventListener('touchstart', onTouchStart);
    root.removeEventListener('touchmove', onTouchMove);
    root.removeEventListener('touchend', onTouchEnd);
    root.removeEventListener('touchcancel', onTouchCancel);
    root.removeEventListener('mousedown', onMouseDown);
    root.removeEventListener('click', onClick, true);
    root.removeEventListener('contextmenu', onMenu);
  };
}
