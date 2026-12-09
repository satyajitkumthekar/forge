/**
 * MoveSheet - move one planned workout to another day, today up to 62 days
 * ahead (MOVE_DAYS). Everything the coach set (exercises, targets, notes) comes along.
 */

import React, { useEffect, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import DayPicker from '@/components/training/DayPicker';
import Button from '@/components/ui/Button';
import { db } from '@/lib/database';
import { addDays, dayShort, relativeDay, trainingErrorMessage } from '@/utils/training';

/** How far ahead a workout can move (also the most one load can cover) */
const MOVE_DAYS = 62;

interface MoveSheetProps {
  session: { id: string; name: string; session_date: string } | null;
  /** Whose calendar it is: the sheet loads every day it can reach for the dots */
  userId: string;
  today: string;
  /** Days already known to have a workout, dotted while the rest load */
  marked?: Set<string>;
  onClose: () => void;
  onMoved: (newDate: string) => void;
}

export default function MoveSheet({ session, userId, today, marked, onClose, onMoved }: MoveSheetProps) {
  const [date, setDate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reachable, setReachable] = useState<Set<string> | null>(null);

  const sessionId = session?.id;
  useEffect(() => {
    setDate(null);
    setError(null);
    setBusy(false);
    setReachable(null);
    if (!sessionId) return;
    // The screen behind only loaded a few weeks, and a dot missing from a
    // later day would read as "free". If this fails the dots stay as they
    // were: they're a hint, and the move itself still reports its own errors.
    let live = true;
    db.training
      .getRange(userId, today, addDays(today, MOVE_DAYS))
      .then((range) => {
        if (live) setReachable(new Set(range.sessions.filter((s) => s.status !== 'removed').map((s) => s.session_date)));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sessionId, userId, today]);

  const dots = reachable ? new Set([...(marked ?? []), ...reachable]) : marked;

  if (!session) return null;

  const move = async () => {
    if (!date) return;
    setBusy(true);
    setError(null);
    try {
      await db.training.moveSession(session.id, date, today);
      onMoved(date);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't move it. Try again."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      title={`Move ${session.name}`}
      subtitle={`Now on ${dayShort(session.session_date)}`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button className="flex-1" onClick={move} disabled={!date || busy || date === session.session_date}>
            {busy ? 'Moving…' : date ? `Move to ${relativeDay(date, today) === 'Today' ? 'today' : dayShort(date)}` : 'Pick a day'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex gap-2">
          {[0, 1].map((offset) => {
            const day = addDays(today, offset);
            const active = date === day;
            return (
              <button
                key={offset}
                onClick={() => setDate(day)}
                disabled={day === session.session_date}
                className={`min-h-[36px] px-3 rounded-full text-xs font-medium border transition duration-150 ease-spring active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
                  active ? 'bg-ink text-white border-ink' : 'bg-paper-inset text-ink border-line hover:bg-paper-deep'
                }`}
              >
                {offset === 0 ? 'Today' : 'Tomorrow'}
              </button>
            );
          })}
        </div>
        <DayPicker
          min={today}
          max={addDays(today, MOVE_DAYS)}
          value={date}
          onChange={setDate}
          today={today}
          marked={dots}
          current={session.session_date}
        />
        {error && (
          <p className="text-xs text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
