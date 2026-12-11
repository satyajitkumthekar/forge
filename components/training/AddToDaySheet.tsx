/**
 * AddToDaySheet - the client adds a workout or a habit to one day.
 *
 *   Workout   Start from scratch, or one of their own workouts
 *   Habit     a few words, or one of their own habits
 *
 * One day only: the day shown, or another day of the same week (Change).
 * Only the coach sets up repeats. Adding fails visibly here; nothing is
 * retried.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import Sheet from '@/components/training/Sheet';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import type { AddWorkoutSource, ClientProgram, ClientWorkout, TrainingSession } from '@/types/training';
import { addDays, dayShort, isLiveProgram, plural, trainingErrorMessage, weekDates, WEEKDAY_SHORT, weekStartOf } from '@/utils/training';
import { canAddWorkoutOn } from '@/utils/training-workout';

interface AddToDaySheetProps {
  /** The day to add to; null keeps the sheet closed */
  date: string | null;
  userId: string;
  today: string;
  /** All of the client's programs: their habits are offered again */
  programs: ClientProgram[];
  onClose: () => void;
  /** The new workout, as saved */
  onAdded: (session: TrainingSession) => void;
  onHabitAdded: (name: string, date: string) => void;
}

type Kind = 'workout' | 'habit';

const SCRATCH = 'scratch';
const NEW_HABIT = 'new-habit';
/** A client's habits reach this many days either side of today */
const HABIT_DAYS = 6;

const canAddHabitOn = (date: string, today: string): boolean => date >= addDays(today, -HABIT_DAYS) && date <= addDays(today, HABIT_DAYS);

function ChoiceRow({ title, sub, onPress, disabled }: { title: string; sub?: string; onPress: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className="w-full min-h-[52px] pl-5 pr-4 py-2 flex items-center gap-3 text-left hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150 disabled:cursor-default disabled:hover:bg-transparent"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink break-words">{title}</span>
        {sub && <span className="block text-xs text-ink-muted mt-px">{sub}</span>}
      </span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="text-ink-muted shrink-0" aria-hidden="true">
        <path d="M9 18l6-6-6-6" />
      </svg>
    </button>
  );
}

const uniqueByName = <T extends { name: string }>(list: T[]): T[] => {
  const seen = new Set<string>();
  return list.filter((item) => {
    const key = item.name.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export default function AddToDaySheet({ date, userId, today, programs, onClose, onAdded, onHabitAdded }: AddToDaySheetProps) {
  const open = date !== null;
  const [kind, setKind] = useState<Kind>('workout');
  const [day, setDay] = useState(date ?? today);
  const [changing, setChanging] = useState(false);
  const [workouts, setWorkouts] = useState<ClientWorkout[] | null>(null);
  const [habits, setHabits] = useState<{ name: string }[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loads = useRef(0);

  const programHabits = useMemo(
    () => programs.filter(isLiveProgram).flatMap((p) => (p.content.habits ?? []).map((h) => ({ name: h.name }))),
    [programs]
  );

  const load = useCallback(async () => {
    const seq = ++loads.current;
    setLoadError(null);
    setWorkouts(null);
    setHabits(null);
    try {
      const [own, added] = await Promise.all([
        db.training.listClientWorkouts(userId),
        db.training.listClientHabits(userId, addDays(today, -365), addDays(today, 400)),
      ]);
      if (seq !== loads.current) return;
      setWorkouts(uniqueByName(own));
      setHabits(uniqueByName([...added, ...programHabits]));
    } catch (err) {
      if (seq !== loads.current) return;
      setLoadError(trainingErrorMessage(err, "Couldn't load your list. Check your connection and try again."));
    }
  }, [userId, today, programHabits]);

  useEffect(() => {
    if (!date) return;
    setKind('workout');
    setDay(date);
    setChanging(false);
    setName('');
    setAdding(null);
    setError(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  if (!date) return null;

  const allowed = (d: string) => (kind === 'habit' ? canAddHabitOn(d, today) : canAddWorkoutOn(d, today));
  const week = weekDates(weekStartOf(date));

  const changeKind = (next: string) => {
    setKind(next as Kind);
    setError(null);
    // A habit's day stays within a week of today
    if (next === 'habit' && !canAddHabitOn(day, today)) setDay(week.find((d) => canAddHabitOn(d, today)) ?? today);
    // Back to Workout: if the habit rule moved the day out of this week, return to the day that was tapped
    if (next === 'workout' && !week.includes(day)) setDay(date);
  };

  const addWorkout = async (key: string, source: AddWorkoutSource) => {
    if (adding) return;
    setAdding(key);
    setError(null);
    try {
      onAdded(await db.training.addWorkoutToDay(userId, day, source, today));
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't add it. Check your connection and try again."));
    } finally {
      setAdding(null);
    }
  };

  const addHabit = async (key: string, habitName: string) => {
    const clean = habitName.trim().replace(/\s+/g, ' ');
    if (adding || !clean) return;
    setAdding(key);
    setError(null);
    try {
      await db.training.addHabit(userId, { name: clean }, day, null, today);
      onHabitAdded(clean, day);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't add it. Check your connection and try again."));
    } finally {
      setAdding(null);
    }
  };

  const busy = adding !== null;

  return (
    <Sheet open flush title="Add" onClose={onClose} busy={busy}>
      <div className="px-5 pb-1">
        <SegmentedControl
          size="md"
          fullWidth
          options={[
            { value: 'workout', label: 'Workout' },
            { value: 'habit', label: 'Habit' },
          ]}
          value={kind}
          onChange={changeKind}
        />
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-sm text-ink tabular-nums">{day === today ? `Today, ${dayShort(day)}` : dayShort(day)}</span>
          <Button variant="text" size="sm" onClick={() => setChanging((c) => !c)} disabled={busy} className="-mr-2">
            {changing ? 'Done' : 'Change'}
          </Button>
        </div>
        {changing && (
          <div className="mt-1 flex gap-1.5 animate-fade-in" role="radiogroup" aria-label="Day">
            {week.map((d, i) => {
              const on = d === day;
              return (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={dayShort(d)}
                  disabled={busy || !allowed(d)}
                  onClick={() => setDay(d)}
                  className={`flex-1 min-h-[44px] rounded-ctrl text-center transition-colors duration-150 disabled:opacity-40 disabled:cursor-default ${
                    on ? 'border-[1.5px] border-ink text-ink' : 'border border-line text-ink-soft hover:border-line-strong'
                  }`}
                >
                  <span className="block text-[11px]">{WEEKDAY_SHORT[i]}</span>
                  <span className="block text-[13px] font-medium tabular-nums">{Number(d.slice(8, 10))}</span>
                </button>
              );
            })}
          </div>
        )}
        {error && (
          <p className="mt-2 text-xs text-danger" role="alert">
            {error}
          </p>
        )}
      </div>

      {kind === 'workout' ? (
        <div className="mt-2 border-t border-line-divider">
          <ChoiceRow title="Start from scratch" sub={adding === SCRATCH ? 'Adding…' : undefined} onPress={() => addWorkout(SCRATCH, { blank: true })} disabled={busy} />
        </div>
      ) : (
        <form
          className="mt-3 px-5 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addHabit(NEW_HABIT, name);
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder="New habit…"
            aria-label="New habit"
            disabled={busy}
            className="min-w-0 flex-1 h-11 px-3 text-base border border-line-strong rounded-ctrl bg-paper-raised text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-ink-muted"
          />
          <Button size="sm" onClick={() => addHabit(NEW_HABIT, name)} disabled={busy || !name.trim()}>
            {adding === NEW_HABIT ? 'Adding…' : 'Add'}
          </Button>
        </form>
      )}

      {loadError ? (
        <div className="mx-5 mt-4">
          <p className="text-sm text-ink" role="alert">
            {loadError}
          </p>
          <Button variant="text" size="sm" onClick={load}>
            Try again
          </Button>
        </div>
      ) : workouts === null || habits === null ? (
        <div className="px-5 pt-4 space-y-4" aria-label="Loading">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3.5 w-24" />
        </div>
      ) : kind === 'workout' ? (
        workouts.length > 0 && (
          <>
            <div className="text-xs text-ink-muted mx-5 mt-3.5 mb-1">Your workouts</div>
            <div className="divide-y divide-line-divider">
              {workouts.map((w) => (
                <ChoiceRow
                  key={w.id}
                  title={w.name}
                  sub={adding === w.id ? 'Adding…' : plural(w.blocks.length, 'exercise')}
                  onPress={() => addWorkout(w.id, { client_workout_id: w.id })}
                  disabled={busy}
                />
              ))}
            </div>
          </>
        )
      ) : (
        habits.length > 0 && (
          <>
            <div className="text-xs text-ink-muted mx-5 mt-3.5 mb-1">Your habits</div>
            <div className="divide-y divide-line-divider">
              {habits.map((h) => (
                <ChoiceRow key={h.name} title={h.name} sub={adding === h.name ? 'Adding…' : undefined} onPress={() => addHabit(h.name, h.name)} disabled={busy} />
              ))}
            </div>
          </>
        )
      )}
    </Sheet>
  );
}
