/**
 * OverflowMenu - a ⋯ button that opens a small floating menu, for the rare
 * actions on a screen or a row (Move, Rename, Save to library, Remove...).
 * Common actions stay on screen as text buttons; only the rare ones go here.
 *
 *   <OverflowMenu
 *     accessibilityLabel="More for Lower A"
 *     items={[
 *       { label: 'Move', onPress: () => setMoving(session) },
 *       { label: 'Rename', onPress: startRename },
 *       { label: 'Remove', onPress: askToRemove, destructive: true },
 *     ]}
 *   />
 *
 * Props
 *   items               the menu, top to bottom: { label, onPress, destructive? }.
 *                       Picking one closes the menu, then calls onPress.
 *                       destructive draws it in red; it does not ask first,
 *                       so open a ConfirmDialog from onPress for anything lost.
 *   accessibilityLabel  names the ⋯ button for screen readers. Defaults to
 *                       "More"; say what it's for when a screen has several.
 *   align               "end" (default) lines the menu up with the button's
 *                       right edge, "start" with its left edge.
 *   disabled            greys the button out.
 *   className           extra classes for the ⋯ button, e.g. "-mr-2" to sit
 *                       flush with a card's edge.
 *   icon                drawn on the button in place of the ⋯.
 *
 * Behaviour: the button is a 44px tap target. The menu floats above
 * everything, sheets and dialogs included, with a soft shadow. It opens below
 * the button, or above it when there isn't room, and closes on a press
 * outside it, Escape, scrolling or resizing. Arrow keys move between items.
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface OverflowMenuItem {
  label: string;
  onPress: () => void;
  destructive?: boolean;
}

interface OverflowMenuProps {
  items: OverflowMenuItem[];
  accessibilityLabel?: string;
  align?: 'start' | 'end';
  disabled?: boolean;
  className?: string;
  /** Drawn on the button in place of the ⋯ */
  icon?: React.ReactNode;
}

/** Each item is a 44px row; the menu adds 4px above and below */
const ITEM_HEIGHT = 44;
const MENU_PADDING = 8;
/** Space between the button and the menu, and the menu and the screen edge */
const GAP = 4;
const EDGE = 8;

interface Placement {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  above: boolean;
}

export default function OverflowMenu({
  items,
  accessibilityLabel = 'More',
  align = 'end',
  disabled = false,
  className = '',
  icon,
}: OverflowMenuProps) {
  const [placement, setPlacement] = useState<Placement | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const open = placement !== null;

  const close = useCallback((returnFocus: boolean) => {
    setPlacement(null);
    if (returnFocus) buttonRef.current?.focus({ preventScroll: true });
  }, []);

  // Placed against the button as it sits now: below it, or above it when
  // the menu would run off the bottom of the screen
  const openMenu = () => {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const height = items.length * ITEM_HEIGHT + MENU_PADDING;
    const above = rect.bottom + GAP + height > window.innerHeight - EDGE && rect.top - GAP - height >= EDGE;
    setPlacement({
      ...(above ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
      ...(align === 'end'
        ? { right: Math.max(EDGE, window.innerWidth - rect.right) }
        : { left: Math.max(EDGE, rect.left) }),
      above,
    });
  };

  // Keyboard users land on the first item (pointer users see no focus ring)
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open]);

  // A press outside, Escape, scrolling or resizing closes it. Escape is
  // caught first, so a sheet the menu sits in stays open.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close(true);
    };
    const onMove = () => close(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, close]);

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const rows = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    if (rows.length === 0) return;
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number) => {
      event.preventDefault();
      rows[(to + rows.length) % rows.length]?.focus();
    };
    if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(rows.length - 1);
    else if (event.key === 'Tab') {
      event.preventDefault();
      close(true);
    }
  };

  const choose = (item: OverflowMenuItem) => {
    close(true);
    item.onPress();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? close(false) : openMenu())}
        disabled={disabled}
        aria-label={accessibilityLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={`w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-full text-ink hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150 disabled:text-ink-faint disabled:pointer-events-none ${
          open ? 'bg-paper-inset' : ''
        } ${className}`}
      >
        {icon ?? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.6" />
            <circle cx="12" cy="12" r="1.6" />
            <circle cx="19" cy="12" r="1.6" />
          </svg>
        )}
      </button>

      {placement &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={accessibilityLabel}
            onKeyDown={onMenuKeyDown}
            style={{
              position: 'fixed',
              top: placement.top,
              bottom: placement.bottom,
              left: placement.left,
              right: placement.right,
              maxWidth: `calc(100vw - ${EDGE * 2}px)`,
            }}
            className={`z-[90] min-w-[176px] py-1 bg-paper-raised border border-line rounded-[14px] shadow-overlay ${
              placement.above ? 'animate-entry-in' : 'animate-toast-in'
            }`}
          >
            {items.map((item, index) => (
              <button
                key={`${index}-${item.label}`}
                type="button"
                role="menuitem"
                onClick={() => choose(item)}
                className={`w-full min-h-[44px] px-4 flex items-center text-left text-sm outline-none hover:bg-paper-inset focus-visible:bg-paper-inset active:bg-paper-deep transition-colors duration-150 ${
                  item.destructive ? 'text-danger' : 'text-ink'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
}
