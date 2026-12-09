/**
 * TrainToday - the client's day: today's workout (or "Rest day" and what's
 * next), the cardio habit on cardio days, and any workout missed earlier this
 * week with a one-tap "Do it today".
 */

import React, { useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import StatePill from '@/components/training/StatePill';
import type { TrainingRange, TrainingSession } from '@/types/training';
import {
  addDays,
  cardioTargetOn,
  dayLong,
  plural,
  programOn,
  nextProgram,
  relativeDay,
  sessionState,
  totalSets,
  weekStartOf,
  dayShort,
} from '@/utils/training';

interface TrainTodayProps {
  range: TrainingRange;
  today: string;
  onOpen: (session: TrainingSession) => void;
  onDoToday: (session: TrainingSession) => Promise<void>;
  onCardio: (date: string, target: number | null, logged: number | null) => void;
}

export default function TrainToday({ range, today, onOpen, onDoToday, onCardio }: TrainTodayProps) {
  const [moving, setMoving] = useState<string | null>(null);
  const live = range.sessions.filter((s) => s.status !== 'removed');
  const todays = live.filter((s) => s.session_date === today);
  const weekStart = weekStartOf(today);
  const missed = live.filter(
    (s) => s.session_date >= weekStart && s.session_date < today && s.status === 'planned' && s.sets.length === 0
  );
  const next = live.find((s) => s.session_date > today && s.status === 'planned');
  const program = programOn(range.programs, today);
  const upcoming = program ? null : nextProgram(range.programs, today);
  const cardioTarget = cardioTargetOn(range.programs, today);
  const cardioLogged = range.cardio.find((c) => c.log_date === today)?.minutes ?? null;

  const doToday = async (session: TrainingSession) => {
    setMoving(session.id);
    try {
      await onDoToday(session);
    } finally {
      setMoving(null);
    }
  };

  return (
    <div className="space-y-3 animate-fade-in">
      <h2 className="text-sm font-semibold tracking-tight text-ink px-1">{dayLong(today)}</h2>

      {todays.length > 0 ? (
        todays.map((session) => <TodayCard key={session.id} session={session} today={today} onOpen={onOpen} />)
      ) : (
        <Card className="p-5">
          <div className="text-base font-semibold tracking-tight text-ink">Rest day</div>
          <p className="text-sm text-ink-muted mt-1">
            {next
              ? `Next: ${next.name} ${relativeDay(next.session_date, today) === 'Tomorrow' ? 'tomorrow' : `on ${relativeDay(next.session_date, today)}`}.`
              : upcoming
                ? `${upcoming.name} starts ${dayShort(upcoming.start_date)}.`
                : program
                  ? 'Nothing else planned in the next couple of weeks.'
                  : 'No program right now. Your coach will set up the next one.'}
          </p>
          {next && (
            <button
              onClick={() => onOpen(next)}
              className="mt-3 text-xs font-medium text-ink-soft underline underline-offset-2 decoration-line-strong hover:text-ink"
            >
              Look at {next.name}
            </button>
          )}
        </Card>
      )}

      {(cardioTarget != null || cardioLogged != null) && (
        <CardioRow target={cardioTarget} logged={cardioLogged} onPress={() => onCardio(today, cardioTarget, cardioLogged)} />
      )}

      {missed.length > 0 && (
        <div className="space-y-2">
          {missed.map((session) => (
            <div key={session.id} className="rounded-card border border-warn/25 bg-warn-soft px-4 py-3 flex items-center justify-between gap-3 animate-entry-in">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink break-words">You missed {session.name}</div>
                <div className="text-xs text-ink-muted">Planned for {relativeDay(session.session_date, today) === 'Yesterday' ? 'yesterday' : dayShort(session.session_date)}</div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => doToday(session)} disabled={moving === session.id}>
                {moving === session.id ? 'Moving…' : 'Do it today'}
              </Button>
            </div>
          ))}
        </div>
      )}

      {program?.notes && (
        <Card className="p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1">About {program.name}</div>
          <p className="text-sm text-ink-soft whitespace-pre-line break-words">{program.notes}</p>
        </Card>
      )}

      {program && <EndsNote end={program.end_date} today={today} />}
    </div>
  );
}

function TodayCard({ session, today, onOpen }: { session: TrainingSession; today: string; onOpen: (s: TrainingSession) => void }) {
  const state = sessionState(session, today);
  const sets = totalSets(session.blocks);
  const names = session.blocks.map((b) => b.name);
  return (
    <Card className="p-5 animate-entry-in">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-base font-semibold tracking-tight text-ink break-words">{session.name}</div>
          <div className="text-xs text-ink-muted mt-0.5 tabular-nums">
            {plural(session.blocks.length, 'exercise')} · {plural(sets, 'set')}
            {state === 'in_progress' ? ` · ${session.sets.length} ticked` : ''}
          </div>
        </div>
        <StatePill state={state} />
      </div>
      {session.instructions && <p className="text-sm text-ink-soft mt-3 line-clamp-2 break-words">{session.instructions}</p>}
      <p className="text-xs text-ink-muted mt-2 line-clamp-2">{names.join(' · ')}</p>
      <Button fullWidth className="mt-4" variant={state === 'done' ? 'secondary' : 'primary'} onClick={() => onOpen(session)}>
        {state === 'done' ? 'View workout' : state === 'in_progress' ? 'Continue' : 'Start workout'}
      </Button>
    </Card>
  );
}

export function CardioRow({ target, logged, onPress, disabled }: { target: number | null; logged: number | null; onPress: () => void; disabled?: boolean }) {
  const done = logged != null;
  return (
    <button
      onClick={onPress}
      disabled={disabled}
      className="w-full text-left rounded-card border border-line bg-paper-raised shadow-card px-4 py-3 flex items-center gap-3 hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:opacity-60 disabled:cursor-not-allowed"
    >
      <span
        className={`h-7 w-7 shrink-0 rounded-full flex items-center justify-center transition duration-150 ${
          done ? 'bg-accent-500 text-white' : 'border-2 border-line-strong'
        }`}
      >
        {done && (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
          </svg>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">Cardio</div>
        <div className="text-xs text-ink-muted tabular-nums">
          {done ? `${logged} min done${target ? ` · target ${target}` : ''}` : `${target} min · tap when done`}
        </div>
      </div>
    </button>
  );
}

function EndsNote({ end, today }: { end: string; today: string }) {
  const left = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (left > 6 || left < 0) return null;
  return (
    <p className="text-xs text-ink-muted text-center pt-1">
      {left === 0 ? 'Your program ends today.' : `Your program ends ${relativeDay(end, today) === 'Tomorrow' ? 'tomorrow' : `on ${dayShort(addDays(end, 0))}`}.`}
    </p>
  );
}
