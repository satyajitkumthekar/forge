/**
 * DayPicker - a small Monday-first calendar for choosing one day between
 * min and max (moving or adding a workout). Five weeks show at a time;
 * days that already hold a workout carry a dot.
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

export default function DayPicker({ min, max, value, onChange, today, marked, current }: DayPickerProps) {
  const [start, setStart] = useState(() => weekStartOf(value && value >= min ? value : min));
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => addDays(start, i));
  const canBack = start > min;
  const canForward = addDays(start, WEEKS * 7) <= max;

  const firstMonth = Number(days[0].slice(5, 7)) - 1;
  const lastMonth = Number(days[days.length - 1].slice(5, 7)) - 1;
  const title = firstMonth === lastMonth ? MONTHS[firstMonth] : `${MONTHS[firstMonth]} – ${MONTHS[lastMonth]}`;

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <button
          onClick={() => setStart(addDays(start, -WEEKS * 7))}
          disabled={!canBack}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-ctrl hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Earlier weeks"
        >
          <svg className="w-4 h-4 text-ink-soft" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="text-sm font-semibold tracking-tight text-ink">{title}</div>
        <button
          onClick={() => setStart(addDays(start, WEEKS * 7))}
          disabled={!canForward}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-ctrl hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Later weeks"
        >
          <svg className="w-4 h-4 text-ink-soft" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      <div className="grid grid-cols-7 gap-y-1 text-center">
        {WEEKDAY_LETTER.map((letter, i) => (
          <div key={i} className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint py-1">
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
                onClick={() => onChange(day)}
                disabled={disabled}
                aria-label={day}
                aria-pressed={selected}
                className={`relative h-10 w-10 rounded-full text-sm tabular-nums transition duration-150 ease-spring ${
                  selected
                    ? 'bg-ink text-white font-semibold'
                    : disabled
                      ? 'text-ink-faint/60 cursor-not-allowed'
                      : day === current
                        ? 'text-ink-muted border border-dashed border-line-strong'
                        : 'text-ink hover:bg-paper-inset active:scale-[0.95]'
                } ${isToday && !selected ? 'font-semibold underline underline-offset-4 decoration-1' : ''}`}
              >
                {dayNum}
                {marked?.has(day) && (
                  <span className={`absolute bottom-1 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full ${selected ? 'bg-white' : 'bg-ink-muted'}`} />
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
