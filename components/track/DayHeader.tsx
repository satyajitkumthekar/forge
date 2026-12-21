/**
 * DayHeader - the top of the Track screen. The day on screen is the title
 * ("Today", "Yesterday", or the weekday), with a small stepper under it:
 * back a day, the date (tap it for the calendar), forward a day, and a way
 * back to today when another day is showing. On the right, as quiet words:
 * Meals, the weight button (passed in as children) and Settings.
 */

import React from 'react';
import { Link } from 'expo-router';

interface DayHeaderProps {
  /** "Today", "Yesterday", "Tomorrow" or the weekday */
  title: string;
  /** "Tue 22 Dec" */
  subtitle: string;
  onPrevious: () => void;
  onNext: () => void;
  /** The last day that can be opened is showing */
  nextDisabled: boolean;
  onOpenCalendar: () => void;
  /** Given when another day is showing: draws the "Today" way back */
  onToday?: () => void;
  onMeals: () => void;
  /** The weight button */
  children?: React.ReactNode;
}

const STEP =
  'w-9 h-10 flex items-center justify-center rounded-ctrl hover:text-ink active:text-ink transition-colors duration-150';

export default function DayHeader({
  title,
  subtitle,
  onPrevious,
  onNext,
  nextDisabled,
  onOpenCalendar,
  onToday,
  onMeals,
  children,
}: DayHeaderProps) {
  return (
    <header className="px-4 md:px-6 lg:px-8">
      <div className="max-w-2xl mx-auto flex items-start justify-between gap-2 pt-6">
        <div className="min-w-0">
          <h1 className="t-title truncate">{title}</h1>
          {/* The stepper's buttons are 40px tall for the thumb; the row is
              pulled up and left so the date sits close under the title and
              the first arrow lines up with the title's edge */}
          <div className="-mt-[9px] -ml-4 flex items-center h-10 text-[13px] text-ink-muted">
            <button onClick={onPrevious} className={STEP} aria-label="Previous day">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <button
              onClick={onOpenCalendar}
              className="h-10 -mx-1 px-1 inline-flex items-center gap-1 rounded-ctrl tabular-nums whitespace-nowrap hover:text-ink active:text-ink transition-colors duration-150"
              aria-label={`${subtitle}. Open calendar`}
            >
              {subtitle}
              <svg className="w-3 h-3 text-ink-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            <button
              onClick={onNext}
              disabled={nextDisabled}
              className={`${STEP} disabled:text-line-strong disabled:cursor-default`}
              aria-label="Next day"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 18l6-6-6-6" />
              </svg>
            </button>
            {onToday && (
              <button
                onClick={onToday}
                className="h-10 px-1.5 rounded-ctrl font-medium text-ink hover:text-ink-soft active:opacity-70 transition duration-150 animate-fade-in"
              >
                Today
              </button>
            )}
          </div>
        </div>

        <div className="-mt-1.5 -mr-3 flex items-center shrink-0">
          <button
            type="button"
            onClick={onMeals}
            className="h-11 px-2 rounded-ctrl text-sm font-medium text-ink hover:text-ink-soft active:opacity-70 transition duration-150 whitespace-nowrap"
          >
            Meals
          </button>
          {children}
          <Link
            href="/settings"
            className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:text-ink-soft active:opacity-70 transition duration-150"
            aria-label="Settings"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="3" strokeWidth={1.6} />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" />
            </svg>
          </Link>
        </div>
      </div>
    </header>
  );
}
