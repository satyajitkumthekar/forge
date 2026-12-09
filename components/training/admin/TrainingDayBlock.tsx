/**
 * TrainingDayBlock - the training under a day's food in an open client row
 * on the Admin page: each workout with its state and the sets lifted next
 * to the target (↑ where a set beat last time), then cardio. Food stays
 * first; this sits underneath.
 */

import React from 'react';
import StatePill from '@/components/training/StatePill';
import SessionSetsList from '@/components/training/SessionSetsList';
import type { TrainingSession } from '@/types/training';
import { plural, sessionState } from '@/utils/training';

interface TrainingDayBlockProps {
  /** The day this column shows */
  date: string;
  sessions: TrainingSession[];
  cardioLogged: number | null;
  cardioTarget: number | null;
  today: string;
}

export default function TrainingDayBlock({ date, sessions, cardioLogged, cardioTarget, today }: TrainingDayBlockProps) {
  if (sessions.length === 0 && cardioLogged == null && cardioTarget == null) return null;
  return (
    <div className="mt-3 pt-2 border-t border-line/70 animate-fade-in">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted mb-1.5">Training</div>
      <div className="max-h-64 overflow-y-auto space-y-2.5 pr-0.5">
        {sessions.map((session) => {
          const state = sessionState(session, today);
          return (
            <div key={session.id}>
              <div className="flex items-start justify-between gap-1.5">
                <span className={`text-xs font-semibold break-words ${state === 'removed' ? 'text-ink-faint line-through' : 'text-ink'}`}>{session.name}</span>
                <StatePill state={state} label={state === 'removed' ? (session.removed_by_client ? 'Removed by client' : 'Removed') : undefined} />
              </div>
              {session.sets.length > 0 ? (
                <div className="mt-1">
                  <SessionSetsList session={session} compact />
                </div>
              ) : state !== 'removed' ? (
                <div className="text-[11px] text-ink-faint">{plural(session.blocks.length, 'exercise')}</div>
              ) : null}
            </div>
          );
        })}
        {(cardioLogged != null || cardioTarget != null) && (
          <div className={`text-[11px] tabular-nums ${cardioLogged != null ? 'text-accent-700 font-semibold' : 'text-ink-faint'}`}>
            {cardioLogged != null ? `Cardio ${cardioLogged} min` : `Cardio ${cardioTarget} min ${date < today ? 'not ticked' : 'planned'}`}
          </div>
        )}
      </div>
    </div>
  );
}
