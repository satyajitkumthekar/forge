/**
 * TrainCalendar - the Calendar view: a planner drawn with nothing but the
 * lines between the days, two days side by side and Sunday across, with only
 * each day's workouts in it. No card and no frame. It opens on this week, with
 * last week above and next week below, each under a thick line. "Load 7 more
 * days" at the top goes further back; ahead it stops there.
 * Tap a workout to open it and do it there and then (one from another day
 * counts as done today). Hold it and it lifts, to be put on any other day; the
 * day it is over makes room and shows it there. A finished one has a tick in a
 * small circle, which goes along with it. One that was removed stays, struck
 * through, and opens to be restored.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
}

/** Room left above this week when it sits at the top */
const TOP_GAP = 16;

export default function TrainCalendar({ sessions, weeksBack, today, onEarlier, onOpen, onStart, onDrop }: TrainCalendarProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const current = useRef<HTMLDivElement | null>(null);
  const [held, setHeld] = useState<{ id: string; day: string | null } | null>(null);
  const [loading, setLoading] = useState(false);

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

  const weekBlock = (start: string) => {
    const name = weekName(start, today);
    const dates = weekRangeLabel(start).replace(' – ', ' to ');
    return (
      <section key={start} className="pb-[22px]" aria-label={name ?? dates}>
        <h2 className="flex items-baseline justify-between gap-3 border-t-[3px] border-ink pt-[9px] pb-1 text-xs text-ink-muted tabular-nums">
          {name && <span className="font-semibold text-ink">{name}</span>}
          <span>{dates}</span>
        </h2>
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
        <h3 className={`text-xs leading-4 tabular-nums ${isToday ? 'font-medium text-clay-text' : 'text-ink-muted'}`}>
          <span className="sr-only">{dayLong(date)}</span>
          <span aria-hidden="true">
            {isToday && 'Today, '}
            {WEEKDAY_SHORT[i]} {Number(date.slice(8, 10))}
          </span>
        </h3>
        {sessions?.filter((s) => s.session_date === date).map(workout)}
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
        data-hold={session.status === 'removed' ? undefined : session.id}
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
const ROW = 'w-full min-h-[30px] grow shrink-0 flex items-start gap-1.5 pt-1 text-left text-[15px] leading-tight font-medium';

function Line({ session, isToday }: { session: TrainingSession; isToday: boolean }) {
  const look = session.status === 'removed' ? 'text-ink-muted line-through' : isToday ? 'text-clay-text' : 'text-ink';
  return (
    <>
      <span className={`min-w-0 flex-1 break-words ${look}`}>{session.name}</span>
      {session.status === 'done' && <DoneTick />}
    </>
  );
}

/** Finished: a tick in a small circle */
function DoneTick() {
  return (
    <span className="h-[18px] w-[18px] shrink-0 flex items-center justify-center rounded-full border-[1.5px] border-clay-text text-clay-text">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <span className="sr-only">Completed</span>
    </span>
  );
}

function CalendarSkeleton() {
  return (
    <div className="border-t-[3px] border-ink pt-8" aria-label="Loading your calendar">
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
