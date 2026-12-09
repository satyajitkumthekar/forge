/**
 * Train - the client's training: Today, Week and Progress.
 * Shown as a tab only to clients who have (or had) a program; Track stays
 * the first screen. Workouts come from the coach: clients log them, move
 * or remove them, and tick cardio, but never build their own.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useFocusEffect } from 'expo-router';
import SegmentedControl from '@/components/admin/SegmentedControl';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import TrainToday from '@/components/training/TrainToday';
import TrainWeek from '@/components/training/TrainWeek';
import ProgressView from '@/components/training/ProgressView';
import WorkoutLogger from '@/components/training/WorkoutLogger';
import MoveSheet from '@/components/training/MoveSheet';
import CardioSheet from '@/components/training/CardioSheet';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/database';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { toast } from '@/lib/toast';
import { appToday } from '@/utils/date';
import type { ClientProgram, TrainingRange, TrainingSession } from '@/types/training';
import {
  addDays,
  dayShort,
  nextProgram,
  programOn,
  relativeDay,
  trainingErrorMessage,
  weekOfLabel,
  weekStartOf,
} from '@/utils/training';

type View = 'today' | 'week' | 'progress';

/** Three weeks from the Monday: the week on screen plus enough to find what's next */
const WINDOW_DAYS = 20;
const RANGE_TTL = 10 * 60 * 1000;

export default function TrainScreen() {
  const { user, signOut } = useAuth();
  const userId = user?.id ?? null;

  const [today, setToday] = useState(() => appToday());
  const [view, setView] = useState<View>('today');
  const [weekStart, setWeekStart] = useState(() => weekStartOf(appToday()));
  const [range, setRange] = useState<TrainingRange | null>(() =>
    getCached<TrainingRange>(CACHE_KEYS.trainingWeek(weekStartOf(appToday())))
  );
  const [error, setError] = useState<string | null>(null);
  const [logger, setLogger] = useState<TrainingSession | null>(null);
  const [moving, setMoving] = useState<TrainingSession | null>(null);
  const [cardio, setCardio] = useState<{ date: string; target: number | null; logged: number | null } | null>(null);
  const [progressKey, setProgressKey] = useState(0);
  const latest = useRef(0);
  const weekRef = useRef(weekStart);
  weekRef.current = weekStart;

  const load = useCallback(
    async (start: string) => {
      if (!userId) return;
      const request = ++latest.current;
      setError(null);
      try {
        const data = await db.training.getRange(userId, start, addDays(start, WINDOW_DAYS));
        if (request !== latest.current) return;
        setRange(data);
        setCached(CACHE_KEYS.trainingWeek(start), data, RANGE_TTL);
      } catch (err) {
        if (request !== latest.current) return;
        setError(trainingErrorMessage(err, "Couldn't load your training."));
      }
    },
    [userId]
  );

  const changeWeek = useCallback(
    (start: string) => {
      setWeekStart(start);
      setRange(getCached<TrainingRange>(CACHE_KEYS.trainingWeek(start)));
      load(start);
    },
    [load]
  );

  // Every visit: re-read the day (the 3 AM rule) and refresh
  useFocusEffect(
    useCallback(() => {
      const now = appToday();
      setToday(now);
      const current = weekStartOf(now);
      if (view === 'today' && weekRef.current !== current) changeWeek(current);
      else load(weekRef.current);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load])
  );

  const switchView = (next: View) => {
    setView(next);
    const current = weekStartOf(today);
    if (next === 'today' && weekStart !== current) changeWeek(current);
  };

  const refresh = () => load(weekStart);

  // Every load returns all programs, whatever the week, so the header keeps
  // the last ones while another week loads instead of flashing a placeholder
  const lastPrograms = useRef<ClientProgram[] | null>(null);
  if (range) lastPrograms.current = range.programs;
  const programs = range?.programs ?? lastPrograms.current;
  const program = programs ? programOn(programs, today) : null;
  const upcoming = programs && !program ? nextProgram(programs, today) : null;
  const programLine = program
    ? `${program.name} · ${weekOfLabel(program, today)}`
    : upcoming
      ? `${upcoming.name} starts ${dayShort(upcoming.start_date)}`
      : null;

  const marked = useMemo(
    () => new Set((range?.sessions ?? []).filter((s) => s.status !== 'removed').map((s) => s.session_date)),
    [range]
  );

  const doToday = async (session: TrainingSession) => {
    try {
      await db.training.moveSession(session.id, today, today);
      toast.success(`${session.name} moved to today`);
      await load(weekStart);
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't move it. Try again."));
    }
  };

  const patchSession = (id: string, patch: Partial<TrainingSession>) =>
    setRange((r) => (r ? { ...r, sessions: r.sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)) } : r));

  const remove = async (session: TrainingSession) => {
    try {
      await db.training.removeSession(session.id);
      patchSession(session.id, { status: 'removed', removed_by_client: true });
      return true;
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't remove it. Try again."));
      return false;
    }
  };

  const restore = async (session: TrainingSession) => {
    try {
      await db.training.restoreSession(session.id);
      patchSession(session.id, { status: 'planned', removed_by_client: false });
      load(weekStart);
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't restore it. Try again."));
    }
  };

  return (
    <div className="h-full flex flex-col bg-paper">
      {/* Frosted in-page header */}
      <div className="bg-paper-raised/80 backdrop-blur-md border-b border-line/70 px-4 md:px-6 lg:px-8 py-3">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-base md:text-lg font-semibold tracking-tight text-ink">Train</h1>
              {programLine ? (
                <p className="text-xs text-ink-muted truncate">{programLine}</p>
              ) : !programs ? (
                <Skeleton className="h-3 w-40 mt-1" />
              ) : null}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Link
                href="/settings"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
                aria-label="Settings"
              >
                <svg className="w-5 h-5 text-ink-soft" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </Link>
              <button
                onClick={() => signOut()}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
                aria-label="Sign out"
              >
                <svg className="w-5 h-5 text-ink-soft" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
              </button>
            </div>
          </div>
          <div className="mt-2">
            <SegmentedControl
              options={[
                { value: 'today', label: 'Today' },
                { value: 'week', label: 'Week' },
                { value: 'progress', label: 'Progress' },
              ]}
              value={view}
              onChange={(v) => switchView(v as View)}
            />
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 md:p-4">
        <div className="max-w-2xl mx-auto pb-8 space-y-3">
          {error && view !== 'progress' && (
            <div className="rounded-card border border-danger/20 bg-danger-soft px-4 py-3 flex items-center justify-between gap-3">
              <span className="text-sm text-danger">{error}</span>
              <Button size="sm" variant="secondary" onClick={refresh}>
                Try again
              </Button>
            </div>
          )}

          {view === 'today' &&
            (range ? (
              <TrainToday
                range={range}
                today={today}
                onOpen={setLogger}
                onDoToday={doToday}
                onCardio={(date, target, logged) => setCardio({ date, target, logged })}
              />
            ) : !error ? (
              <div className="space-y-3">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-44 w-full rounded-card" />
                <Skeleton className="h-14 w-full rounded-card" />
              </div>
            ) : null)}

          {view === 'week' && (
            <>
              <TrainWeek
                range={range}
                weekStart={weekStart}
                today={today}
                onWeekChange={changeWeek}
                onOpen={setLogger}
                onMove={setMoving}
                onRemove={remove}
                onRestore={restore}
                onCardio={(date, target, logged) => setCardio({ date, target, logged })}
              />
              {!range && !error && (
                <div className="space-y-2">
                  {Array.from({ length: 7 }, (_, i) => (
                    <Skeleton key={i} className="h-12 w-full rounded-ctrl" />
                  ))}
                </div>
              )}
            </>
          )}

          {view === 'progress' && userId && <ProgressView userId={userId} today={today} refreshKey={progressKey} />}
        </div>
      </div>

      {logger && (
        <WorkoutLogger
          sessionId={logger.id}
          initial={logger}
          today={today}
          onClose={(changed) => {
            setLogger(null);
            if (changed) {
              refresh();
              setProgressKey((k) => k + 1);
            }
          }}
        />
      )}

      <MoveSheet
        session={moving}
        userId={userId ?? ''}
        today={today}
        marked={marked}
        onClose={() => setMoving(null)}
        onMoved={(date) => {
          const name = moving?.name ?? 'Workout';
          setMoving(null);
          toast.success(`${name} moved to ${relativeDay(date, today) === 'Today' ? 'today' : dayShort(date)}`);
          refresh();
        }}
      />

      {cardio && (
        <CardioSheet
          open
          date={cardio.date}
          target={cardio.target}
          logged={cardio.logged}
          onClose={() => setCardio(null)}
          onSaved={(minutes) => {
            const date = cardio.date;
            setCardio(null);
            setRange((r) => {
              if (!r) return r;
              const others = r.cardio.filter((c) => c.log_date !== date);
              const next = { ...r, cardio: minutes == null ? others : [...others, { log_date: date, minutes }] };
              setCached(CACHE_KEYS.trainingWeek(weekStart), next, RANGE_TTL);
              return next;
            });
            toast.success(minutes == null ? 'Cardio cleared' : `Cardio saved: ${minutes} min`);
          }}
        />
      )}
    </div>
  );
}
