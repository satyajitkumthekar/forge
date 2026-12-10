/**
 * StatePill - a workout's state in one small pill: Done (green), Started,
 * Today (ink), Missed (orange), Planned (grey), Removed (faint).
 */

import React from 'react';
import { STATE_LABELS, type SessionState } from '@/utils/training';

const STYLES: Record<SessionState, string> = {
  done: 'bg-accent-50 text-accent-700',
  in_progress: 'bg-paper-inset text-ink border border-line',
  today: 'bg-ink text-white',
  missed: 'bg-warn-soft text-warn-text',
  planned: 'bg-paper-inset text-ink-muted',
  removed: 'bg-paper-inset text-ink-faint',
};

export default function StatePill({ state, label }: { state: SessionState; label?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${STYLES[state]}`}>
      {state === 'done' && (
        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
        </svg>
      )}
      {label ?? STATE_LABELS[state]}
    </span>
  );
}
