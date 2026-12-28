/**
 * TrainCalendar - the Calendar view: a planner drawn with nothing but the
 * lines between the days, two days side by side and Sunday across, with only
 * each day's workouts in it. No card and no frame. It opens on this week, with
 * last week above and next week below, each under a thick line. "Load 7 more
 * days" at the top goes further back; ahead it stops there.
 * Everything is faded but today and today's workout. A finished one is clay
 * with a line through it and a small tick right beside it.
 * Tap a workout to open it and do it there and then (one from another day
 * counts as done today). Hold it and it lifts, to be put on any other day; the
 * day it is over makes room and shows it there. One that was removed is off
 * its day: its week says "1 removed" where the dates are, and that opens the
 * list to restore it from.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import RemovedSheet from '@/components/training/RemovedSheet';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { attachHoldDrag, scrollerOf } from '@/lib/hold-drag';
import type { TrainingSession } from '@/types/training';
import { addDays, calendarWeeks, dayLong, startsToday, weekName, weekRangeLabel, weekStartOf, WEEKDAY_SHORT } from '@/utils/training';

interface TrainCalendarProps {
  /** Every workout from the first day shown to the last; null while they load */
  sessions: TrainingSession[] | null;
  /** How many weeks before this one are shown */
  weeksBack: number;
  today: string;
  /** Shows 7 more days back. If they don't load the screen says so */
  onEarlier: () => Promise<unknown>;
  /** Opens a workout as it stands */
  onOpen: (session: TrainingSession) => void;
  /** Opens another day's workout to be done today */
  onStart: (session: TrainingSession) => void;
  /** Puts a workout on another day */
  onDrop: (session: TrainingSession, day: string) => void;
  /** Puts a removed workout back on its day; resolves true once it is */
  onRestore: (session: TrainingSession) => Promise<boolean>;
}

/** Room left above this week when it sits at the top */
const TOP_GAP = 16;

export default function TrainCalendar({ sessions, weeksBack, today, onEarlier, onOpen, onStart, onDrop, onRestore }: TrainCalendarProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const current = useRef<HTMLDivElement | null>(null);
  const [held, setHeld] = useState<{ id: string; day: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  // The week whose removed workouts are listed
  const [listed, setListed] = useState<string | null>(null);

  const ready = !!sessions;
  const thisWeek = weekStartOf(today);

  // Opens with this week at the top. Late in a week little may follow it, so
  // what does is given the height of the screen to make that possible.
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current);
    const el = current.current;
    if (!ready || !scroller || !el) return;
    el.style.minHeight = `${scroller.clientHeight - TOP_GAP}px`;
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - TOP_GAP;
    // The next section starts at its own top
    return () => {
      scroller.scrollTop = 0;
    };
  }, [ready, thisWeek]);

  // What changes above must not push away what is being looked at: 7 more
  // days, or a past week that loads a little different from the last time
  const before = useRef({ weeksBack, above: 0 });
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current);
    if (!root.current || !current.current || !scroller) return;
    const top = current.current.getBoundingClientRect().top;
    const above = top - root.current.getBoundingClientRect().top;
    const was = before.current;
    before.current = { weeksBack, above };
    const grew = above - was.above;
    if (!was.above || !grew || held) return;
    const pastOutOfView = top - grew - scroller.getBoundingClientRect().top <= TOP_GAP + 1;
    if (weeksBack > was.weeksBack || pastOutOfView) scroller.scrollTop += grew;
  });

  const now = useRef({ sessions, onDrop });
  now.current = { sessions, onDrop };
  useEffect(() => {
    if (!root.current) return;
    return attachHoldDrag(root.current, {
      onHold: (id, day) => setHeld(id ? { id, day } : null),
      onDrop: (id, day) => {
        const session = now.current.sessions?.find((s) => s.id === id);
        if (session && session.session_date !== day) now.current.onDrop(session, day);
      },
    });
  }, []);

  const loadEarlier = async () => {
    setLoading(true);
    await onEarlier();
    setLoading(false);
  };

  const lifted = held && sessions?.find((s) => s.id === held.id);
  const weeks = calendarWeeks(today, weeksBack);
  const past = weeks.filter((start) => start < thisWeek);
  const onward = weeks.filter((start) => start >= thisWeek);

  const removedIn = (start: string) => (sessions ?? []).filter((s) => s.status === 'removed' && weekStartOf(s.session_date) === start);

  const restore = async (session: TrainingSession) => {
    const last = !!listed && removedIn(listed).length === 1;
    const back = await onRestore(session);
    // The list closes with its last one, and must not open by itself later
    if (back && last) setListed(null);
    return back;
  };

  const weekBlock = (start: string) => {
    const name = weekName(start, today);
    const dates = weekRangeLabel(start).replace(' – ', ' to ');
    const removed = removedIn(start).length;
    return (
      <section key={start} className="pb-[22px]" aria-label={name ?? dates}>
        <div className={`flex items-baseline justify-between gap-3 border-t-[3px] ${LINE} pt-[9px] pb-1 text-xs text-ink-muted tabular-nums`}>
          <h2 className={name ? 'font-semibold' : undefined}>{name ?? dates}</h2>
          {removed > 0 ? (
            // A finger's worth of room around the small words
            <button type="button" onClick={() => setListed(start)} className="relative z-10 -my-3.5 py-3.5 -mr-3 px-3 rounded-ctrl hover:text-ink active:opacity-70 transition duration-150">
              {removed} removed
            </button>
          ) : (
            name && <span>{dates}</span>
          )}
        </div>
        <div className="grid grid-cols-2">{WEEKDAY_SHORT.map((_, i) => dayBlock(addDays(start, i), i))}</div>
      </section>
    );
  };

  const dayBlock = (date: string, i: number) => {
    const isToday = date === today;
    const over = held?.day === date;
    return (
      <div key={date} data-day={date} aria-current={isToday ? 'date' : undefined} className={cell(i)}>
        <span
          aria-hidden="true"
          className={`absolute inset-y-1 -z-10 rounded-ctrl bg-paper-deep transition-opacity duration-150 ${over ? 'opacity-100' : 'opacity-0'} ${
            i % 2 ? 'left-1' : '-left-3'
          } ${i % 2 || i === 6 ? '-right-3' : 'right-1'}`}
        />
        <h3 className={`text-xs leading-4 tabular-nums ${isToday ? 'font-medium text-ink' : 'text-ink-muted'}`}>
          {isToday && <span className="inline-block w-[7px] h-[7px] mr-1.5 rounded-full bg-ink align-[1px]" aria-hidden="true" />}
          <span className="sr-only">{dayLong(date)}</span>
          <span aria-hidden="true">
            {isToday && 'Today, '}
            {WEEKDAY_SHORT[i]} {Number(date.slice(8, 10))}
          </span>
        </h3>
        {sessions?.filter((s) => s.session_date === date && s.status !== 'removed').map(workout)}
        {over && lifted && lifted.session_date !== date && (
          <div className={`${ROW} opacity-30`} aria-hidden="true">
            <Line session={lifted} isToday={isToday} />
          </div>
        )}
      </div>
    );
  };

  const workout = (session: TrainingSession) => {
    const isHeld = held?.id === session.id;
    // Over another day it shows there. It stays on the page, unseen: a finger's
    // moves are only heard while what it touched first is still there
    const elsewhere = isHeld && !!held.day && held.day !== session.session_date;
    return (
      <button
        key={session.id}
        type="button"
        data-hold={session.id}
        onClick={() => (startsToday(session, today) ? onStart(session) : onOpen(session))}
        className={`${elsewhere ? 'hidden' : ROW} ${isHeld ? 'opacity-30' : ''}`}
      >
        <Line session={session} isToday={session.session_date === today} />
      </button>
    );
  };

  return (
    // Nothing to select by holding: a hold lifts
    <div ref={root} data-own-place className="[overflow-anchor:none] select-none [-webkit-touch-callout:none]">
      {!ready ? (
        <CalendarSkeleton />
      ) : (
        <>
          <div className="pb-3 text-center">
            <Button variant="text" size="sm" onClick={loadEarlier} disabled={loading}>
              {loading ? 'Loading…' : 'Load 7 more days'}
            </Button>
          </div>
          {past.map(weekBlock)}
          <div ref={current}>{onward.map(weekBlock)}</div>
          <RemovedSheet sessions={listed ? removedIn(listed) : []} onClose={() => setListed(null)} onRestore={restore} />
        </>
      )}
    </div>
  );
}

/** The lines between the days, and nothing around them. Sunday, the seventh, goes across. */
const LINE = 'border-ink-faint/80';
const cell = (i: number) =>
  `relative isolate flex flex-col py-[9px] ${LINE} ${i > 1 ? 'border-t-2' : ''} ${i % 2 ? 'border-l-2 pl-3' : i < 6 ? 'pr-2.5' : ''} ${
    i < 6 ? 'min-h-[80px]' : 'col-span-2 min-h-[64px]'
  }`;

/** A workout takes all the room under its date, so it is easy to hit and to hold */
const ROW = 'w-full min-h-[30px] grow shrink-0 flex items-start pt-1 text-left text-[15px] leading-tight';

function Line({ session, isToday }: { session: TrainingSession; isToday: boolean }) {
  const done = session.status === 'done';
  const colour = done ? (isToday ? 'text-clay-text' : 'text-clay-text opacity-60') : isToday ? 'text-ink' : 'text-ink-muted';
  return (
    <span className={`min-w-0 break-words ${isToday ? 'font-semibold' : 'font-medium'} ${colour}`}>
      <span className={done ? 'line-through' : undefined}>{session.name}</span>
      {done && (
        <>
          {/* Keeps the tick on the line of the last word */}
          {'\u00a0'}
          <svg className="inline-block align-[-2px]" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          <span className="sr-only">Completed</span>
        </>
      )}
    </span>
  );
}

function CalendarSkeleton() {
  return (
    <div className={`border-t-[3px] ${LINE} pt-8`} aria-label="Loading your calendar">
      <div className="grid grid-cols-2">
        {WEEKDAY_SHORT.map((name, i) => (
          <div key={name} className={cell(i)}>
            <Skeleton className="h-3 w-10" />
            {i < 6 && <Skeleton className="h-4 w-24 mt-2" />}
          </div>
        ))}
      </div>
    </div>
  );
}
