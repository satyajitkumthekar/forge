/**
 * DayPicker - a small Monday-first calendar for choosing one day between
 * min and max (moving or adding a workout). Five weeks show at a time;
 * days that already hold a workout carry a dot. Today's number is
 * underlined; the chosen day is filled ink.
 */

import React, { useState } from 'react';
import { addDays, WEEKDAY_LETTER, weekStartOf } from '@/utils/training';

interface DayPickerProps {
  min: string;
  max: string;
  value: string | null;
  onChange: (date: string) => void;
  today: string;
  /** Days that already have a workout */
  marked?: Set<string>;
  /** Day that is greyed as "now" (the workout's current day) */
  current?: string | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKS = 5;

function Chevron({ back }: { back?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={back ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6'} />
    </svg>
  );
}

export default function DayPicker({ min, max, value, onChange, today, marked, current }: DayPickerProps) {
  const [start, setStart] = useState(() => weekStartOf(value && value >= min ? value : min));
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => addDays(start, i));
  const canBack = start > min;
  const canForward = addDays(start, WEEKS * 7) <= max;

  const firstMonth = Number(days[0].slice(5, 7)) - 1;
  const lastMonth = Number(days[days.length - 1].slice(5, 7)) - 1;
  const title = firstMonth === lastMonth ? MONTHS[firstMonth] : `${MONTHS[firstMonth]} to ${MONTHS[lastMonth]}`;

  const stepClass =
    'w-11 h-11 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150 disabled:text-ink-faint disabled:hover:bg-transparent disabled:cursor-not-allowed';

  return (
    <div>
      <div className="flex items-center justify-between mb-1 -mx-2">
        <button type="button" onClick={() => setStart(addDays(start, -WEEKS * 7))} disabled={!canBack} className={stepClass} aria-label="Earlier weeks">
          <Chevron back />
        </button>
        <div className="text-sm font-semibold text-ink">{title}</div>
        <button type="button" onClick={() => setStart(addDays(start, WEEKS * 7))} disabled={!canForward} className={stepClass} aria-label="Later weeks">
          <Chevron />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-y-1 text-center">
        {WEEKDAY_LETTER.map((letter, i) => (
          <div key={i} className="text-[11px] font-medium text-ink-muted py-1" aria-hidden="true">
            {letter}
          </div>
        ))}
        {days.map((day) => {
          const disabled = day < min || day > max;
          const selected = day === value;
          const isToday = day === today;
          const dayNum = Number(day.slice(8, 10));
          return (
            <div key={day} className="flex justify-center">
              <button
                type="button"
                onClick={() => onChange(day)}
                disabled={disabled}
                aria-label={day}
                aria-pressed={selected}
                className={`relative h-10 w-10 rounded-full text-sm tabular-nums transition-colors duration-150 ${
                  selected
                    ? 'bg-ink text-ink-on font-medium'
                    : disabled
                      ? 'text-ink-faint cursor-not-allowed'
                      : day === current
                        ? 'text-ink-muted border border-dashed border-line-strong'
                        : 'text-ink hover:bg-paper-inset active:bg-paper-deep'
                } ${isToday && !selected ? 'font-semibold underline underline-offset-4 decoration-1' : ''}`}
              >
                {dayNum}
                {marked?.has(day) && (
                  <span className={`absolute bottom-1 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full ${selected ? 'bg-ink-on' : 'bg-ink-muted'}`} />
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
