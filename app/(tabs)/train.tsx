/**
 * Program (the tab once called Train) - the client's training: Day, Calendar
 * and Progress. Day opens on today and steps back and forward. Calendar is the
 * last 7 days and the next 7 on one page, with more of the past on asking, and
 * a workout held there can be dragged to another day.
 * Shown as a tab only to clients who have (or had) a program and whom the
 * owner has switched it on for; anyone else who types this page's address is
 * sent back to Track. Track stays the first screen.
 * The coach plans the program; clients log it, move or
 * remove its workouts, add their own (from scratch, from the program or one
 * they saved), add exercises, and tick cardio and habits.
 * Every save happens on the spot and a failure says so; nothing is queued
 * to retry later.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Redirect, useFocusEffect } from 'expo-router';
import SegmentedControl from '@/components/admin/SegmentedControl';
import TopBar from '@/components/nav/TopBar';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { FoodSkeleton } from '@/components/training/TodayFood';
import TrainToday from '@/components/training/TrainToday';
import TrainCalendar from '@/components/training/TrainCalendar';
import ProgressView from '@/components/training/ProgressView';
import WorkoutLogger from '@/components/training/WorkoutLogger';
import MoveSheet from '@/components/training/MoveSheet';
import Stepper from '@/components/training/Stepper';
import CardioSheet from '@/components/training/CardioSheet';
import AddToDaySheet from '@/components/training/AddToDaySheet';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/database';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { toast } from '@/lib/toast';
import { appToday } from '@/utils/date';
import { useProgramAccess } from '@/utils/tab-bar';
import { useSwipePages } from '@/lib/swipe-pages';
import type { ClientProgram, TrainingRange, TrainingSession } from '@/types/training';
import {
  addDays,
  dayShort,
  inPieces,
  programOn,
  relativeDay,
  trainingErrorMessage,
  WEEKS_BACK,
  weekOfLabel,
  weekStartOf,
} from '@/utils/training';
import type { DueHabit } from '@/utils/training-habits';
import { addedByClient } from '@/utils/training-workout';

type View = 'day' | 'calendar' | 'progress';

/** Three weeks from the Monday: the week on screen plus enough to find what's next */
const WINDOW_DAYS = 20;
const RANGE_TTL = 10 * 60 * 1000;

const dayWord = (date: string, today: string) => {
  const rel = relativeDay(date, today);
  return rel === 'Today' ? 'today' : rel === 'Tomorrow' ? 'tomorrow' : dayShort(date);
};

/** The door: nothing of the Program part loads until this person may see it */
export default function TrainScreen() {
  const access = useProgramAccess();
  if (access === 'no') return <Redirect href="/(tabs)" />;
  if (access === 'checking') return <div className="h-full bg-paper" />;
  return <ProgramScreen />;
}

function ProgramScreen() {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [today, setToday] = useState(() => appToday());
  const [view, setView] = useState<View>('day');
  // The day on the Day view; null follows today
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? today;
  const [weekStart, setWeekStart] = useState(() => weekStartOf(appToday()));
  const [range, setRange] = useState<TrainingRange | null>(() =>
    getCached<TrainingRange>(CACHE_KEYS.trainingWeek(weekStartOf(appToday())))
  );
  const [error, setError] = useState<string | null>(null);
  const [logger, setLogger] = useState<TrainingSession | null>(null);
  // The open workout is another day's, started from Calendar to be done today
  const [asToday, setAsToday] = useState(false);
  // Opened from Day's checklist, which is the start of it
  const [begun, setBegun] = useState(false);
  const [moving, setMoving] = useState<TrainingSession | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [cardio, setCardio] = useState<{ date: string; target: number | null; logged: number | null } | null>(null);
  const [progressKey, setProgressKey] = useState(0);
  // How many weeks back Calendar goes
  const [weeksBack, setWeeksBack] = useState(WEEKS_BACK);
  const backRef = useRef(weeksBack);
  backRef.current = weeksBack;
  const latest = useRef(0);
  const weekRef = useRef(weekStart);
  weekRef.current = weekStart;
  const viewRef = useRef(view);
  viewRef.current = view;
  const pickedRef = useRef(picked);
  pickedRef.current = picked;

  const load = useCallback(
    async (start: string, back = backRef.current) => {
      if (!userId) return;
      const request = ++latest.current;
      setError(null);
      try {
        // With this week or the next comes all that Calendar shows; a week
        // further back is for Day alone
        const thisWeek = weekStartOf(appToday());
        const near = start >= thisWeek;
        const from = near ? addDays(thisWeek, -7 * WEEKS_BACK) : start;
        const older = near && back > WEEKS_BACK ? inPieces(addDays(thisWeek, -7 * back), addDays(from, -1)) : [];
        const [main, ...before] = await Promise.all([
          db.training.getRange(userId, from, addDays(start, WINDOW_DAYS)),
          ...older.map((piece) => db.training.getRange(userId, piece.from, piece.to)),
        ]);
        if (request !== latest.current) return;
        const data = { ...main, sessions: [...before.flatMap((b) => b.sessions), ...main.sessions] };
        setRange(data);
        setWeeksBack(back);
        setCached(CACHE_KEYS.trainingWeek(start), data, RANGE_TTL);
      } catch (err) {
        if (request !== latest.current) return;
        setError(trainingErrorMessage(err, "Couldn't load your training. Check your connection and try again."));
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
  const visit = useCallback(() => {
    const now = appToday();
    setToday(now);
    const shown = weekStartOf(pickedRef.current ?? now);
    if (viewRef.current === 'day' && weekRef.current !== shown) changeWeek(shown);
    else load(weekRef.current);
  }, [load, changeWeek]);
  useFocusEffect(visit);

  // Coming back to a screen left open (another app, a locked phone, another
  // browser tab) is a visit too: a workout may have been done elsewhere
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') visit();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [visit]);

  const switchView = (next: View) => {
    setView(next);
    // Calendar may have loaded another week; the day needs its own
    const shown = weekStartOf(day);
    if (next === 'day' && weekStart !== shown) changeWeek(shown);
    // and a week further back was loaded without what Calendar shows
    const now = weekStartOf(today);
    if (next === 'calendar' && weekStart < now) changeWeek(now);
  };

  const openLogger = (session: TrainingSession, how: { asToday?: boolean; begun?: boolean } = {}) => {
    setAsToday(!!how.asToday);
    setBegun(!!how.begun);
    setLogger(session);
  };

  const swipeRef = useSwipePages('/train', view, (next) => switchView(next as View));

  const showDay = (date: string) => {
    setPicked(date === today ? null : date);
    setView('day');
    const start = weekStartOf(date);
    if (weekStart !== start) changeWeek(start);
  };

  const refresh = () => load(weekRef.current);

  // Every load returns all programs, whatever the week, so they stay known
  // while another week loads
  const lastPrograms = useRef<ClientProgram[]>([]);
  if (range) lastPrograms.current = range.programs;
  const programs = range?.programs ?? lastPrograms.current;

  const marked = useMemo(
    () => new Set((range?.sessions ?? []).filter((s) => s.status !== 'removed').map((s) => s.session_date)),
    [range]
  );

  // Changes the range on screen and its cached copy together
  const updateRange = (fn: (r: TrainingRange) => TrainingRange) =>
    setRange((r) => {
      if (!r) return r;
      const next = fn(r);
      setCached(CACHE_KEYS.trainingWeek(weekRef.current), next, RANGE_TTL);
      return next;
    });

  const patchSession = (id: string, patch: Partial<TrainingSession>) =>
    updateRange((r) => ({ ...r, sessions: r.sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));

  // The coach's workout is marked removed (and can come back); one the
  // client added is deleted
  const remove = async (session: TrainingSession) => {
    try {
      if (addedByClient(session)) {
        await db.training.deleteSession(session.id);
        updateRange((r) => ({ ...r, sessions: r.sessions.filter((s) => s.id !== session.id) }));
        toast.success(`${session.name} removed`);
      } else {
        await db.training.removeSession(session.id);
        patchSession(session.id, { status: 'removed', removed_by_client: true });
        // The day drops it from view, so say where it went (Calendar still shows it)
        toast.success(`${session.name} removed. You can restore it from Calendar.`);
      }
      return true;
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't remove it. Check your connection and try again."));
      return false;
    }
  };

  /** A removed workout goes back on its day */
  const restore = async (session: TrainingSession) => {
    try {
      await db.training.restoreSession(session.id);
      patchSession(session.id, { status: 'planned', removed_by_client: false });
      toast.success(`${session.name} is back on ${dayShort(session.session_date)}`);
      refresh();
      return true;
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't restore it. Check your connection and try again."));
      return false;
    }
  };

  // Dragged to another day in Calendar: it sits there at once, and goes back
  // with a reason if that didn't save
  const dropOn = async (session: TrainingSession, date: string) => {
    // A load already on its way would put it back for a moment
    latest.current++;
    patchSession(session.id, { session_date: date });
    try {
      await db.training.moveSession(session.id, date, today);
    } catch (err) {
      patchSession(session.id, { session_date: session.session_date });
      toast.error(trainingErrorMessage(err, "Couldn't move it. Check your connection and try again."));
    }
    refresh();
  };

  // A habit tick shows at once; if it doesn't save it goes back, and the
  // card says why (nothing retries on its own)
  const tickHabit = async (habit: DueHabit, date: string, done: boolean): Promise<string | null> => {
    const setTick = (on: boolean) =>
      updateRange((r) => {
        const habits = r.habits ?? { items: [], ticks: [] };
        const same = (t: (typeof habits.ticks)[number]) =>
          t.log_date === date &&
          (habit.client_habit_id
            ? t.client_habit_id === habit.client_habit_id
            : t.client_program_id === habit.client_program_id && t.habit_key?.toLowerCase() === habit.key.toLowerCase());
        const others = habits.ticks.filter((t) => !same(t));
        const tick = habit.client_habit_id
          ? { client_program_id: null, habit_key: null, client_habit_id: habit.client_habit_id, log_date: date }
          : { client_program_id: habit.client_program_id, habit_key: habit.key, log_date: date };
        return { ...r, habits: { ...habits, ticks: on ? [...others, tick] : others } };
      });
    setTick(done);
    try {
      if (habit.client_habit_id) await db.training.tickClientHabit(habit.client_habit_id, date, done, today);
      else if (habit.client_program_id) await db.training.tickHabit(habit.client_program_id, habit.key, date, done, today);
      setProgressKey((k) => k + 1);
      return null;
    } catch (err) {
      setTick(!done);
      const message = trainingErrorMessage(err, '');
      return !message || message.startsWith("Couldn't reach")
        ? `Couldn't save the tick for ${habit.name}. Check your connection and try again.`
        : message;
    }
  };

  const added = (session: TrainingSession) => {
    setAdding(null);
    updateRange((r) => ({ ...r, sessions: [...r.sessions.filter((s) => s.id !== session.id), session] }));
    // Today's opens straight away; another day's waits on that day
    if (session.session_date === today) openLogger(session);
    else toast.success(`${session.name} added to ${dayWord(session.session_date, today)}`);
    refresh();
  };

  const habitAdded = (name: string, date: string) => {
    setAdding(null);
    toast.success(`${name} added to ${dayWord(date, today)}`);
    refresh();
  };

  /** A habit the client added themself comes off; it fails visibly */
  const removeHabit = async (habit: DueHabit) => {
    if (!habit.client_habit_id) return;
    try {
      await db.training.stopHabit(habit.client_habit_id, today);
      refresh();
      setProgressKey((k) => k + 1);
    } catch (err) {
      toast.error(trainingErrorMessage(err, `Couldn't remove ${habit.name}. Check your connection and try again.`));
    }
  };

  const openCardio = (date: string, target: number | null, logged: number | null) => setCardio({ date, target, logged });

  const shownProgram = programOn(programs, day);

  return (
    <div ref={swipeRef} className="h-full flex flex-col bg-paper">
      <TopBar />

      {/* Header on the page: Day | Calendar | Progress, then Settings. No title:
          the tab bar already says Program. kg or lbs is in Settings. */}
      <header className="px-4 md:px-6 lg:px-8">
        <div className="max-w-2xl mx-auto flex items-center gap-1.5 pt-4">
          <h1 className="sr-only">Program</h1>
          <div className="min-w-0 flex-1">
            <SegmentedControl
              size="md"
              fullWidth
              options={[
                { value: 'day', label: 'Day' },
                { value: 'calendar', label: 'Calendar' },
                { value: 'progress', label: 'Progress' },
              ]}
              value={view}
              onChange={(v) => switchView(v as View)}
            />
          </div>
            <Link
              href="/settings"
              className="w-11 h-11 -mr-3 flex-shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:text-ink-soft active:opacity-70 transition duration-150"
              aria-label="Settings"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="3" strokeWidth={1.6} />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.6}
                  d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"
                />
              </svg>
            </Link>
        </div>
        {/* Above the page, so it is seen wherever Calendar is scrolled to */}
        {error && view !== 'progress' && (
          <div className="max-w-2xl mx-auto mt-3 flex items-center justify-between gap-3" role="alert">
            <span className="text-[13px] text-danger">{error}</span>
            <Button variant="text" size="sm" onClick={refresh} className="shrink-0">
              Try again
            </Button>
          </div>
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-4 md:px-6 lg:px-8">
        <div data-swipe-content className="max-w-2xl mx-auto pt-[18px] pb-8">
          {view === 'day' && (
            <>
              <Stepper
                label={dayShort(day)}
                unit="day"
                onPrevious={() => showDay(addDays(day, -1))}
                onNext={() => showDay(addDays(day, 1))}
                // As far forward as is loaded: the end of next week
                nextDisabled={day >= addDays(weekStartOf(today), 13)}
                back={day !== today ? { label: 'Today', onPress: () => showDay(today) } : undefined}
                note={shownProgram ? weekOfLabel(shownProgram, day) : undefined}
              />
              {range ? (
                <TrainToday
                  range={range}
                  day={day}
                  today={today}
                  onOpen={(session) => openLogger(session)}
                  onStart={(session) => openLogger(session, { begun: true })}
                  onMove={setMoving}
                  onRemove={remove}
                  onAddWorkout={setAdding}
                  onCardio={openCardio}
                  onTickHabit={tickHabit}
                  onRemoveHabit={removeHabit}
                />
              ) : !error ? (
                <div className="mt-3 pt-1" aria-label="Loading the day">
                  <FoodSkeleton />
                  <Skeleton className="h-3.5 w-16 mt-8 mb-3" />
                  {[0, 1].map((i) => (
                    <div key={i} className="flex items-center gap-[13px] h-[46px]">
                      <Skeleton className="h-[22px] w-[22px]" />
                      <Skeleton className="h-4 w-28" />
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          )}

          {view === 'calendar' && (range || !error) && (
            <TrainCalendar
              sessions={range?.sessions ?? null}
              weeksBack={weeksBack}
              today={today}
              onEarlier={() => load(weekRef.current, backRef.current + 1)}
              onOpen={(session) => openLogger(session)}
              onStart={(session) => openLogger(session, { asToday: true })}
              onDrop={dropOn}
              onRestore={restore}
            />
          )}

          {view === 'progress' && userId && <ProgressView userId={userId} today={today} refreshKey={progressKey} />}
        </div>
      </div>

      {logger && (
        <WorkoutLogger
          key={logger.id}
          sessionId={logger.id}
          initial={logger}
          today={today}
          asToday={asToday}
          begun={begun}
          programs={programs}
          onMove={setMoving}
          onClose={(changed) => {
            setLogger(null);
            if (changed) {
              refresh();
              setProgressKey((k) => k + 1);
            }
          }}
        />
      )}

      {userId && (
        <AddToDaySheet
          date={adding}
          userId={userId}
          today={today}
          programs={programs}
          onClose={() => setAdding(null)}
          onAdded={added}
          onHabitAdded={habitAdded}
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
          // Moved from inside the workout: it closes, and the day it went to shows it
          if (logger && moving && logger.id === moving.id) setLogger(null);
          setMoving(null);
          toast.success(`${name} moved to ${dayWord(date, today)}`);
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
            updateRange((r) => {
              const others = r.cardio.filter((c) => c.log_date !== date);
              return { ...r, cardio: minutes == null ? others : [...others, { log_date: date, minutes }] };
            });
            toast.success(minutes == null ? 'Cardio cleared' : `Cardio saved: ${minutes} min`);
          }}
        />
      )}
    </div>
  );
}
