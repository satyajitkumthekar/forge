/**
 * Sheet - the app's bottom sheet: a dimmed backdrop, a cream panel that
 * slides up with a drag handle, the title (and a quiet subtitle) with Close
 * in plain words, a scrolling body and an optional pinned footer for the one
 * main button.
 * Tap outside or press Escape to close, except while it's saving (busy), so
 * a failure always has somewhere to show.
 *
 * flush  the body has no side padding: lists whose rows run edge to edge
 *        bring their own (px-5 lines up with the title)
 * tall   the panel keeps one height whatever it holds (pickers, whose list
 *        changes as you search), instead of growing with its content
 */

import React, { useEffect } from 'react';
import Button from '@/components/ui/Button';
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
  flush?: boolean;
  tall?: boolean;
}

export default function Sheet({ open, title, subtitle, onClose, children, footer, size = 'md', busy = false, flush = false, tall = false }: SheetProps) {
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
        <div className="absolute inset-0 bg-ink/30 animate-fade-in" onClick={close} />
        <div className="absolute bottom-0 left-0 right-0">
          <div
            className={`${size === 'lg' ? 'max-w-lg' : 'max-w-md'} mx-auto bg-paper-raised rounded-t-[20px] shadow-overlay animate-sheet-up flex flex-col ${
              tall ? 'h-[85vh]' : 'max-h-[88vh]'
            }`}
            style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            <div className="w-9 h-1 rounded-full bg-line-strong mx-auto mt-2 shrink-0" />
            <div className="flex items-start justify-between gap-3 pl-5 pr-4 pt-3 pb-2 shrink-0">
              <div className="min-w-0 pt-0.5">
                <h2 className="text-[17px] font-semibold tracking-[-0.01em] leading-snug text-ink break-words">{title}</h2>
                {subtitle && <div className="text-xs text-ink-muted mt-px">{subtitle}</div>}
              </div>
              <Button variant="text" onClick={close} disabled={busy} className="-mt-2.5 -mr-1 px-1 shrink-0">
                Close
              </Button>
            </div>
            <div className={`flex-1 overflow-y-auto pb-4 ${flush ? '' : 'px-5'}`}>{children}</div>
            {footer && <div className="shrink-0 border-t border-line bg-paper-raised px-4 pt-3 pb-4 flex gap-2">{footer}</div>}
          </div>
        </div>
      </div>
    </Portal>
  );
}
