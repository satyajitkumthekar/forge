/**
 * TrainWeek - Monday to Sunday, one row per day: each workout with its state
 * and the cardio tick on cardio days. A workout's ⋯ opens Move and Remove;
 * a removed one stays visible (faint) with Undo, then Restore.
 */

import React, { useEffect, useState } from 'react';
import WeekSelector from '@/components/admin/WeekSelector';
import Sheet from '@/components/training/Sheet';
import StatePill from '@/components/training/StatePill';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import type { TrainingRange, TrainingSession } from '@/types/training';
import {
  addDays,
  cardioTargetOn,
  dayShort,
  sessionState,
  weekDates,
  weekRangeLabel,
  weekStartOf,
  WEEKDAY_SHORT,
} from '@/utils/training';

interface TrainWeekProps {
  range: TrainingRange | null;
  weekStart: string;
  today: string;
  onWeekChange: (weekStart: string) => void;
  onOpen: (session: TrainingSession) => void;
  onMove: (session: TrainingSession) => void;
  onRemove: (session: TrainingSession) => Promise<boolean>;
  onRestore: (session: TrainingSession) => Promise<void>;
  onCardio: (date: string, target: number | null, logged: number | null) => void;
}

export default function TrainWeek({ range, weekStart, today, onWeekChange, onOpen, onMove, onRemove, onRestore, onCardio }: TrainWeekProps) {
  const [menuFor, setMenuFor] = useState<TrainingSession | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<TrainingSession | null>(null);
  const [justRemoved, setJustRemoved] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!justRemoved) return;
    const timer = setTimeout(() => setJustRemoved(null), 6000);
    return () => clearTimeout(timer);
  }, [justRemoved]);

  const currentWeek = weekStartOf(today);
  const days = weekDates(weekStart);

  const remove = async (session: TrainingSession) => {
    setConfirmRemove(null);
    setBusy(session.id);
    const ok = await onRemove(session);
    setBusy(null);
    if (ok) setJustRemoved(session.id);
  };

  const restore = async (session: TrainingSession) => {
    setBusy(session.id);
    await onRestore(session);
    setBusy(null);
    setJustRemoved(null);
  };

  return (
    <div className="space-y-3">
      <WeekSelector
        label={weekRangeLabel(weekStart)}
        isCurrentWeek={weekStart === currentWeek}
        onPrev={() => onWeekChange(addDays(weekStart, -7))}
        onNext={() => onWeekChange(addDays(weekStart, 7))}
        onGoToCurrent={() => onWeekChange(currentWeek)}
        currentLabel="This week"
        allowFuture
      />

      {!range ? null : (
        <div className="bg-paper-raised rounded-card border border-line shadow-card divide-y divide-line overflow-hidden animate-fade-in">
          {days.map((day, i) => {
            const sessions = range.sessions.filter((s) => s.session_date === day);
            const cardioTarget = cardioTargetOn(range.programs, day);
            const cardioLogged = range.cardio.find((c) => c.log_date === day)?.minutes ?? null;
            const isToday = day === today;
            return (
              <div key={day} className={`flex gap-3 px-3 py-3 ${isToday ? 'bg-paper-inset/60' : ''}`}>
                <div className="w-11 shrink-0 text-center pt-0.5">
                  <div className={`text-[11px] font-semibold uppercase tracking-wider ${isToday ? 'text-ink' : 'text-ink-muted'}`}>{WEEKDAY_SHORT[i]}</div>
                  <div
                    className={`mx-auto mt-0.5 h-7 w-7 rounded-full flex items-center justify-center text-sm tabular-nums ${
                      isToday ? 'bg-ink text-white font-semibold' : 'text-ink-soft'
                    }`}
                  >
                    {Number(day.slice(8, 10))}
                  </div>
                </div>
                <div className="min-w-0 flex-1 space-y-1.5 py-0.5">
                  {sessions.length === 0 && cardioTarget == null && cardioLogged == null && (
                    <div className="text-sm text-ink-faint pt-1.5">Rest</div>
                  )}
                  {sessions.map((session) => {
                    const state = sessionState(session, today);
                    const removed = state === 'removed';
                    const canChange = session.status === 'planned' && session.sets.length === 0;
                    return (
                      <div key={session.id} className="flex items-center gap-1 animate-entry-in">
                        <button
                          onClick={() => (removed ? undefined : onOpen(session))}
                          disabled={removed}
                          className="min-w-0 flex-1 text-left flex items-center gap-2 min-h-[40px] rounded-ctrl -ml-1 px-1 hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:hover:bg-transparent disabled:cursor-default"
                        >
                          <span className={`text-sm font-medium break-words ${removed ? 'text-ink-faint line-through' : 'text-ink'}`}>{session.name}</span>
                          <StatePill
                            state={state}
                            label={removed ? (session.removed_by_client ? 'Removed' : 'Removed by coach') : undefined}
                          />
                        </button>
                        {removed ? (
                          <button
                            onClick={() => restore(session)}
                            disabled={busy === session.id}
                            className="min-h-[40px] px-2.5 text-xs font-semibold text-ink rounded-ctrl hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:opacity-50"
                          >
                            {busy === session.id ? '…' : justRemoved === session.id ? 'Undo' : 'Restore'}
                          </button>
                        ) : canChange ? (
                          <button
                            onClick={() => setMenuFor(session)}
                            disabled={busy === session.id}
                            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-ctrl text-ink-muted hover:bg-paper-inset active:bg-paper-deep transition duration-150"
                            aria-label={`Move or remove ${session.name}`}
                          >
                            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                              <circle cx="5" cy="12" r="1.6" />
                              <circle cx="12" cy="12" r="1.6" />
                              <circle cx="19" cy="12" r="1.6" />
                            </svg>
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                  {(cardioTarget != null || cardioLogged != null) && (
                    <button
                      onClick={() => onCardio(day, cardioTarget, cardioLogged)}
                      disabled={day > today}
                      className="flex items-center gap-2 min-h-[32px] rounded-ctrl -ml-1 px-1 hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:hover:bg-transparent disabled:cursor-default"
                    >
                      <span
                        className={`h-5 w-5 rounded-full flex items-center justify-center ${
                          cardioLogged != null ? 'bg-accent-500 text-white' : 'border-[1.5px] border-line-strong'
                        }`}
                      >
                        {cardioLogged != null && (
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </span>
                      <span className={`text-xs tabular-nums ${cardioLogged != null ? 'text-ink font-medium' : 'text-ink-muted'}`}>
                        Cardio {cardioLogged ?? cardioTarget} min
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Sheet open={!!menuFor} title={menuFor?.name ?? ''} subtitle={menuFor ? dayShort(menuFor.session_date) : undefined} onClose={() => setMenuFor(null)}>
        {menuFor && (
          <div className="space-y-1 -mx-1">
            <MenuItem
              label="Open workout"
              onPress={() => {
                const s = menuFor;
                setMenuFor(null);
                onOpen(s);
              }}
            />
            <MenuItem
              label="Move to another day"
              onPress={() => {
                const s = menuFor;
                setMenuFor(null);
                onMove(s);
              }}
            />
            <MenuItem
              label="Remove from my week"
              danger
              onPress={() => {
                const s = menuFor;
                setMenuFor(null);
                setConfirmRemove(s);
              }}
            />
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={!!confirmRemove}
        title={`Remove ${confirmRemove?.name ?? 'this workout'}?`}
        message="It comes off your calendar and your coach sees it was removed. You can undo it."
        confirmLabel="Remove"
        destructive
        onConfirm={() => confirmRemove && remove(confirmRemove)}
        onCancel={() => setConfirmRemove(null)}
      />
    </div>
  );
}

function MenuItem({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onPress}
      className={`w-full text-left min-h-[48px] px-3 rounded-ctrl text-sm font-medium hover:bg-paper-inset active:bg-paper-deep transition duration-150 ${
        danger ? 'text-danger' : 'text-ink'
      }`}
    >
      {label}
    </button>
  );
}
