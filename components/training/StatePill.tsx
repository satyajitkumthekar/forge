/**
 * StatePill - a workout's state in a few quiet words, no pill behind them:
 * Done, In progress and Today in ink, Missed in the "needs a look" ochre,
 * Planned and Removed muted. Shared by the Train tab and the coach's views.
 */

import React from 'react';
import { STATE_LABELS, type SessionState } from '@/utils/training';

const TONES: Record<SessionState, string> = {
  done: 'text-ink',
  in_progress: 'text-ink',
  today: 'text-ink',
  missed: 'text-warn-text',
  planned: 'text-ink-muted',
  removed: 'text-ink-muted',
};

const LABELS: Record<SessionState, string> = { ...STATE_LABELS, in_progress: 'In progress' };

export default function StatePill({ state, label, className = '' }: { state: SessionState; label?: string; className?: string }) {
  return <span className={`text-[11px] leading-4 whitespace-nowrap ${TONES[state]} ${className}`}>{label ?? LABELS[state]}</span>;
}
