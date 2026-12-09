/**
 * Sheet - the app's bottom sheet (same look as CalendarSheet): dimmed
 * backdrop, a rounded panel that slides up, a drag handle, a title, a
 * scrolling body and an optional pinned footer for the buttons.
 * Tap outside or press Escape to close, except while it's saving (busy), so
 * a failure always has somewhere to show.
 */

import React, { useEffect } from 'react';
import Portal from './Portal';

interface SheetProps {
  open: boolean;
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** 'lg' for pickers and longer forms */
  size?: 'md' | 'lg';
  /** Saving: the sheet stays open until the result is known */
  busy?: boolean;
}

export default function Sheet({ open, title, subtitle, onClose, children, footer, size = 'md', busy = false }: SheetProps) {
  const close = () => {
    if (!busy) onClose();
  };

  useEffect(() => {
    if (!open || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  return (
    <Portal>
      <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label={title}>
        <div className="absolute inset-0 bg-ink/40 animate-fade-in" onClick={close} />
        <div className="absolute bottom-0 left-0 right-0">
          <div
            className={`${size === 'lg' ? 'max-w-lg' : 'max-w-md'} mx-auto bg-paper-raised rounded-t-card shadow-overlay animate-sheet-up flex flex-col max-h-[88vh]`}
            style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            <div className="w-9 h-1 rounded-full bg-line-strong mx-auto mt-2 shrink-0" />
            <div className="flex items-start justify-between gap-3 px-4 pt-3 pb-2 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-semibold tracking-tight text-ink break-words">{title}</h2>
                {subtitle && <div className="text-xs text-ink-muted mt-0.5">{subtitle}</div>}
              </div>
              <button
                onClick={close}
                disabled={busy}
                className="-mr-2 -mt-1 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-ctrl text-ink-muted hover:bg-paper-inset active:bg-paper-deep transition duration-150 shrink-0 disabled:opacity-40 disabled:pointer-events-none"
                aria-label="Close"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 pb-4">{children}</div>
            {footer && <div className="shrink-0 border-t border-line px-4 py-3 flex gap-2">{footer}</div>}
          </div>
        </div>
      </div>
    </Portal>
  );
}
