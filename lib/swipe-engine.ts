/**
 * The swipe itself: the page follows the finger, the name of where it is
 * going locks in once it has gone far enough (with a tick where the phone
 * allows one), and letting go slides the old page out as the new one slides
 * in. Past the first or last page it pulls back like elastic.
 *
 * No React and no routing in here (lib/swipe-pages.ts does that), so it can
 * be tried on a plain page on a real phone.
 *
 * Native listeners: sheets, dialogs and the workout logger are portaled to
 * <body>, so a finger inside them never reaches the page under them. Touch
 * only: a mouse or trackpad does nothing here.
 */

import {
  AXIS_SLOP,
  TAP_DRIFT,
  atEdge,
  axisOf,
  commits,
  fingerSpeed,
  lockDistance,
  rubberBand,
  scrollerKeeps,
  settleMs,
  type SwipeStep,
} from '../utils/swipe';

export interface SwipeTarget {
  /** Shown beside the finger while dragging */
  name: string;
  /** Another section of the same page: only its content moves, the header stays */
  within: boolean;
  /** Change the section or the page */
  go: () => void;
  /** The screen that holds the new page, once there is one */
  arrive: () => HTMLElement | null;
}

const EASE = 'cubic-bezier(0.22, 0.8, 0.2, 1)';

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const canBuzz = () => typeof navigator.vibrate === 'function';

/**
 * A short tick. Android phones have vibrate(). iPhones up to iOS 26.4 tick
 * when a switch is flipped; newer ones give a website no way to, and nothing
 * happens there.
 */
export function tick() {
  try {
    if (canBuzz()) {
      navigator.vibrate(10);
      return;
    }
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.display = 'none';
    const flip = document.createElement('input');
    flip.type = 'checkbox';
    flip.setAttribute('switch', '');
    label.appendChild(flip);
    document.head.appendChild(label);
    label.click();
    label.remove();
  } catch {
    // A tick is a nicety: never let it stop the swipe
  }
}

/** Whether what's under the finger wants it for itself, and which areas scroll sideways there */
function under(target: EventTarget | null, root: HTMLElement): { taken: boolean; scrollers: HTMLElement[] } {
  const scrollers: HTMLElement[] = [];
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    // Typing, charts read by dragging, and anything floating over the page
    if (el.matches('input, textarea, select, [contenteditable="true"], [data-no-swipe], [role="dialog"], [role="slider"]')) {
      return { taken: true, scrollers };
    }
    const style = getComputedStyle(el);
    if (style.position === 'fixed') return { taken: true, scrollers };
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(style.overflowX)) scrollers.push(el);
  }
  return { taken: false, scrollers };
}

const contentOf = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-swipe-content]') ?? root;

/**
 * A page that slides in comes solid: its own fades jump to their end. (Turning
 * them off instead would play them again once turned back on.)
 */
function finishFades(el: HTMLElement) {
  el.getAnimations({ subtree: true }).forEach((a) => {
    // Loading shimmers and spinners go on for ever: leave those be
    if ('animationName' in a && a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  });
}

/**
 * The box the moving page is seen through: its scrolling area, below any
 * header that stays put. `moved` is how far the element is pushed right now.
 */
function windowOf(el: HTMLElement, root: HTMLElement, moved: number) {
  let frame = el;
  while (frame !== root && !/auto|scroll/.test(getComputedStyle(frame).overflowY) && frame.parentElement) {
    frame = frame.parentElement;
  }
  const box = frame.getBoundingClientRect();
  let top = box.top;
  if (el !== root) {
    const head = root.querySelector<HTMLElement>('[data-swipe-header]')?.getBoundingClientRect();
    if (head && head.height) top = Math.max(top, head.bottom);
  }
  return {
    left: frame === el ? box.left - moved : box.left,
    top,
    width: box.width,
    height: Math.max(0, box.bottom - top),
  };
}

/** A still picture of the page being left, to slide out while the real one changes */
function picture(el: HTMLElement, root: HTMLElement, dx: number) {
  const seen = windowOf(el, root, dx);
  const at = el.getBoundingClientRect();
  const looks = getComputedStyle(root);

  const frame = document.createElement('div');
  frame.setAttribute('data-swipe-ghost', '');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('inert', '');
  Object.assign(frame.style, {
    position: 'fixed',
    left: `${seen.left}px`,
    top: `${seen.top}px`,
    width: `${seen.width}px`,
    height: `${seen.height}px`,
    overflow: 'hidden',
    pointerEvents: 'none',
    zIndex: '40',
  });

  const slider = document.createElement('div');
  Object.assign(slider.style, {
    position: 'absolute',
    inset: '0',
    // Solid, so the page arriving under it never shows through
    background: looks.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'rgb(var(--c-paper))' : looks.backgroundColor,
    color: looks.color,
    fontFamily: looks.fontFamily,
    fontSize: looks.fontSize,
    lineHeight: looks.lineHeight,
    transform: `translateX(${dx}px)`,
  });

  const copy = el.cloneNode(true) as HTMLElement;
  Object.assign(copy.style, {
    position: 'absolute',
    left: `${at.left - dx - seen.left}px`,
    top: `${at.top - seen.top}px`,
    width: `${at.width}px`,
    height: `${at.height}px`,
    margin: '0',
    transform: 'none',
    visibility: 'visible',
  });
  // A copied radio button would take the tick from the real one
  copy.querySelectorAll('input[name]').forEach((input) => input.removeAttribute('name'));

  slider.appendChild(copy);
  frame.appendChild(slider);
  document.body.appendChild(frame);

  // Scrolled places and typed words don't copy by themselves
  const real = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))];
  const twin = [copy, ...Array.from(copy.querySelectorAll<HTMLElement>('*'))];
  real.forEach((from, i) => {
    const to = twin[i];
    if (!to) return;
    if (from.scrollTop) to.scrollTop = from.scrollTop;
    if (from.scrollLeft) to.scrollLeft = from.scrollLeft;
    if ((from instanceof HTMLTextAreaElement || from instanceof HTMLInputElement) && from.type !== 'file') {
      (to as HTMLInputElement).value = from.value;
    }
  });

  return { frame, slider, width: seen.width };
}

function makeLabel(step: SwipeStep, name: string) {
  const label = document.createElement('div');
  label.setAttribute('data-swipe-label', '');
  label.setAttribute('aria-hidden', 'true');
  label.textContent = step === 1 ? `${name} ›` : `‹ ${name}`;
  Object.assign(label.style, {
    position: 'fixed',
    zIndex: '41',
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
    padding: '8px 11px',
    borderRadius: '999px',
    fontFamily: 'Inter, -apple-system, sans-serif',
    fontSize: '13px',
    fontWeight: '500',
    lineHeight: '16px',
    opacity: '0',
    color: 'rgb(var(--c-ink-muted))',
    transform: 'translate(-50%, -50%)',
    transition: 'background-color 120ms, color 120ms, transform 120ms',
  });
  document.body.appendChild(label);
  return label;
}

function lockLabel(label: HTMLElement, locked: boolean) {
  label.style.backgroundColor = locked ? 'rgb(var(--c-paper-deep))' : 'transparent';
  label.style.color = locked ? 'rgb(var(--c-ink))' : 'rgb(var(--c-ink-muted))';
  label.style.transform = `translate(-50%, -50%) scale(${locked ? 1.08 : 1})`;
  label.toggleAttribute('data-locked', locked);
}

interface Drag {
  x: number;
  y: number;
  /** Where the finger went down, and the furthest it has been from there, sideways */
  from: number;
  far: number;
  /** Sideways areas under the finger, and where each stood before it moved them */
  scrollers: { el: HTMLElement; left: number }[];
  /** 'x' once it is a swipe */
  axis: 'x' | null;
  samples: { x: number; at: number }[];
  dx: number;
  step: SwipeStep;
  to: SwipeTarget | null;
  el: HTMLElement | null;
  label: HTMLElement | null;
  locked: boolean;
}

export function attachSwipe(root: HTMLElement, targetFor: (step: SwipeStep) => SwipeTarget | null): () => void {
  let drag: Drag | null = null;
  /** Ends whatever is still sliding, at once */
  let settle: (() => void) | null = null;

  // While the page is moved, the box around it must not scroll sideways.
  // 'clip' rather than 'hidden', which would unstick a sticky header.
  const held = new Map<HTMLElement, string>();
  const hold = (el: HTMLElement) => {
    const around = el.parentElement;
    if (!around || held.has(around)) return;
    held.set(around, around.style.overflowX);
    around.style.overflowX = 'clip';
  };
  const letGo = () => {
    held.forEach((was, el) => (el.style.overflowX = was));
    held.clear();
  };

  const rest = (el: HTMLElement | null) => {
    if (!el) return;
    el.style.transform = '';
    el.style.visibility = '';
  };

  const move = (d: Drag, dx: number) => {
    const step: SwipeStep = dx < 0 ? 1 : -1;
    if (step !== d.step || !d.el) {
      d.step = step;
      d.to = targetFor(step);
      const el = !d.to || d.to.within ? contentOf(root) : root;
      if (d.el && d.el !== el) rest(d.el);
      d.el = el;
      hold(el);
      d.label?.remove();
      d.label = d.to ? makeLabel(step, d.to.name) : null;
      d.locked = false;
    }
    d.dx = d.to ? dx : rubberBand(dx, window.innerWidth);
    if (!calm()) d.el.style.transform = `translate3d(${d.dx}px, 0, 0)`;

    if (!d.label) return;
    const seen = windowOf(d.el, root, calm() ? 0 : d.dx);
    const far = lockDistance(window.innerWidth);
    const gap = Math.abs(d.dx);
    const half = Math.max(gap / 2, 40);
    d.label.style.top = `${seen.top + seen.height * 0.42}px`;
    d.label.style.left = `${d.step === 1 ? seen.left + seen.width - half : seen.left + half}px`;
    d.label.style.opacity = String(Math.min(1, gap / (far * 0.75)));
    const locked = gap >= far;
    if (locked !== d.locked) {
      d.locked = locked;
      lockLabel(d.label, locked);
      // Android can tick the moment it locks; an iPhone only as the finger lifts
      if (locked && canBuzz()) tick();
    }
  };

  /** Back to where it was */
  const springBack = (d: Drag) => {
    const el = d.el;
    d.label?.remove();
    if (!el) return letGo();
    let slide: Animation | null = null;
    const done = () => {
      if (settle !== done) return;
      settle = null;
      slide?.cancel();
      rest(el);
      letGo();
    };
    settle = done;
    if (calm() || !d.dx) return done();
    slide = el.animate([{ transform: `translate3d(${d.dx}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }], {
      duration: 220,
      easing: EASE,
    });
    el.style.transform = '';
    slide.onfinish = done;
  };

  /** On to the next page */
  const turn = (d: Drag, speed: number) => {
    const { to, el, step, dx } = d;
    if (!to || !el) return springBack(d);
    d.label?.remove();
    if (!canBuzz() || !d.locked) tick();
    // Leaving the page puts the keyboard away
    const typing = document.activeElement;
    if (typing instanceof HTMLElement && root.contains(typing)) typing.blur();
    if (calm()) {
      rest(el);
      letGo();
      to.go();
      return;
    }

    const old = picture(el, root, dx);
    el.style.visibility = 'hidden';
    let arrived: HTMLElement | null = null;
    let slides: Animation[] = [];
    let timer = 0;
    let frame = 0;
    const done = () => {
      if (settle !== done) return;
      settle = null;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      slides.forEach((s) => s.cancel());
      old.frame.remove();
      rest(el);
      rest(arrived);
      letGo();
    };
    settle = done;
    // Never leave the picture behind: a tab in the background draws no frames
    timer = window.setTimeout(done, 1500);
    to.go();

    let waited = 0;
    const slideIn = () => {
      const screen = to.arrive();
      // Two frames to draw it; a page opened for the first time may take more
      if (waited++ < 1 || (!screen?.getClientRects().length && waited < 30)) {
        frame = requestAnimationFrame(slideIn);
        return;
      }
      rest(el);
      const duration = settleMs(old.width - Math.abs(dx), speed);
      const options: KeyframeAnimationOptions = { duration, easing: EASE, fill: 'forwards' };
      slides = [
        old.slider.animate([{ transform: `translateX(${dx}px)` }, { transform: `translateX(${-step * old.width}px)` }], options),
      ];
      if (screen) {
        arrived = to.within ? contentOf(screen) : screen;
        finishFades(arrived);
        hold(arrived);
        // Not held at the end: the page is then simply where it belongs
        slides.push(
          arrived.animate(
            [{ transform: `translateX(${dx + step * old.width}px)` }, { transform: 'translateX(0)' }],
            { duration, easing: EASE }
          )
        );
      }
      slides[0].onfinish = done;
      clearTimeout(timer);
      timer = window.setTimeout(done, duration + 250);
    };
    frame = requestAnimationFrame(slideIn);
  };

  const onStart = (e: TouchEvent) => {
    if (drag) {
      springBack(drag);
      drag = null;
    }
    // A new finger ends whatever was still sliding
    settle?.();
    // A second finger is a pinch
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (atEdge(touch.clientX, window.innerWidth)) return;
    const found = under(e.target, root);
    if (found.taken) return;
    drag = {
      x: touch.clientX,
      y: touch.clientY,
      from: touch.clientX,
      far: 0,
      scrollers: found.scrollers.map((el) => ({ el, left: el.scrollLeft })),
      axis: null,
      samples: [{ x: touch.clientX, at: e.timeStamp }],
      dx: 0,
      step: 1,
      to: null,
      el: null,
      label: null,
      locked: false,
    };
  };

  const onMove = (e: TouchEvent) => {
    const d = drag;
    if (!d) return;
    if (e.touches.length !== 1) {
      drag = null;
      springBack(d);
      return;
    }
    const touch = e.touches[0];
    let dx = touch.clientX - d.x;
    d.far = Math.max(d.far, Math.abs(touch.clientX - d.from));
    // By the phone's clock, not ours: a busy page must not slow a flick down
    d.samples.push({ x: touch.clientX, at: e.timeStamp });
    if (d.samples.length > 12) d.samples.shift();

    if (!d.axis) {
      const axis = axisOf(dx, touch.clientY - d.y);
      if (!axis) return;
      const step: SwipeStep = dx < 0 ? 1 : -1;
      const kept = d.scrollers.some(({ el, left }) =>
        scrollerKeeps({ scrollLeft: left, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }, step)
      );
      // Up or down, a sideways area that can still move, words being
      // selected, or a scroll already under way: not ours
      if (axis === 'y' || kept || !e.cancelable || window.getSelection()?.toString()) {
        drag = null;
        return;
      }
      d.axis = 'x';
      // Count from where the swipe was recognised, so the page doesn't jump
      d.x += Math.sign(dx) * AXIS_SLOP;
      dx = touch.clientX - d.x;
    }

    // Ours now: the page must not scroll under it
    if (e.cancelable) e.preventDefault();
    if (dx !== 0 || d.el) move(d, dx);
  };

  const onEnd = (e: TouchEvent) => {
    const d = drag;
    drag = null;
    if (!d || d.axis !== 'x') return;
    const speed = fingerSpeed(d.samples, e.timeStamp);
    const on = !!d.to && commits({ dx: d.dx, speed, width: window.innerWidth });
    // No click from a finger that was swiping. One that only drifted was tapping.
    if (e.cancelable && (on || d.far > TAP_DRIFT)) e.preventDefault();
    if (on) turn(d, speed);
    else springBack(d);
  };

  const onCancel = () => {
    const d = drag;
    drag = null;
    if (d && d.axis === 'x') springBack(d);
  };

  root.addEventListener('touchstart', onStart, { passive: true });
  root.addEventListener('touchmove', onMove, { passive: false });
  root.addEventListener('touchend', onEnd, { passive: false });
  root.addEventListener('touchcancel', onCancel, { passive: true });

  return () => {
    root.removeEventListener('touchstart', onStart);
    root.removeEventListener('touchmove', onMove);
    root.removeEventListener('touchend', onEnd);
    root.removeEventListener('touchcancel', onCancel);
    // A slide already under way finishes on its own; a drag is dropped
    if (drag) {
      drag.label?.remove();
      rest(drag.el);
      drag = null;
      letGo();
    }
  };
}
