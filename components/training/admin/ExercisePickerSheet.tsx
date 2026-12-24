/**
 * ExercisePickerSheet - search the library, narrow it by body part and tick
 * one or more exercises (a tick circle on each row), then the one black
 * button adds them in the order they were ticked. Used by the coach's
 * workout builder and by clients adding exercises to a workout.
 *
 * onPick may return a promise (the client's adds go to the server one by
 * one): the button says "Adding…" until it settles, and if it settles with
 * { failedIds, error } the ones that failed stay ticked with the error shown,
 * so trying again is one tap. Otherwise the caller closes the sheet.
 * onCreate (coach builders only) adds "Create …" for a new exercise.
 * `single` is for swapping one exercise for another: one can be ticked, and
 * the button says Swap.
 */

import React, { useEffect, useMemo, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { BodyPart, Exercise } from '@/types/training';
import { PICKER_PARTS } from '@/utils/training-workout';

export interface PickOutcome {
  /** Exercises that didn't go in: they stay ticked */
  failedIds: string[];
  /** Says which ones and why, in plain words */
  error: string;
}

interface ExercisePickerSheetProps {
  open: boolean;
  /** The library; null while it loads */
  exercises: Exercise[] | null;
  onClose: () => void;
  onPick: (picked: Exercise[]) => void | Promise<PickOutcome | void>;
  /** Coach builders: opens the new-exercise form with what was typed */
  onCreate?: (name: string) => void;
  /** Words after each exercise's equipment, by id ("last time 100 × 5") */
  notes?: Record<string, string>;
  /** The library couldn't load: said in place of the list, with Try again */
  loadError?: string | null;
  onRetry?: () => void;
  /** Swapping: exactly one is picked */
  single?: boolean;
}

const countLabel = (n: number) => (n === 0 ? 'Add exercises' : `Add ${n} exercise${n === 1 ? '' : 's'}`);

export default function ExercisePickerSheet({ open, exercises, onClose, onPick, onCreate, notes, loadError, onRetry, single = false }: ExercisePickerSheetProps) {
  const [query, setQuery] = useState('');
  const [part, setPart] = useState<BodyPart | 'All'>('All');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setPart('All');
      setPicked([]);
      setBusy(false);
      setError(null);
    }
  }, [open]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (exercises ?? []).filter(
      (e) => (part === 'All' || e.body_part === part) && (!q || e.name.toLowerCase().includes(q) || (e.equipment ?? '').toLowerCase().includes(q))
    );
  }, [exercises, query, part]);

  const toggle = (id: string) => {
    if (busy) return;
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : single ? [id] : [...prev, id]));
  };

  const confirm = async () => {
    const byId = new Map((exercises ?? []).map((e) => [e.id, e]));
    const chosen = picked.map((id) => byId.get(id)).filter((e): e is Exercise => !!e);
    if (chosen.length === 0) return;
    const result = onPick(chosen);
    if (!result || typeof (result as Promise<unknown>).then !== 'function') return;
    setBusy(true);
    setError(null);
    const outcome = await (result as Promise<PickOutcome | void>).catch(
      (): PickOutcome => ({ failedIds: picked, error: `Couldn't ${single ? 'swap it' : 'add them'}. Check your connection and try again.` })
    );
    setBusy(false);
    if (outcome && outcome.failedIds.length > 0) {
      setPicked((prev) => prev.filter((id) => outcome.failedIds.includes(id)));
      setError(outcome.error);
    }
  };

  // Phones keep the keyboard down until they tap the search box
  const wide = typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(min-width: 768px)').matches;

  return (
    <Sheet
      open={open}
      size="lg"
      flush
      tall
      title={single ? 'Swap exercise' : 'Add exercises'}
      onClose={onClose}
      busy={busy}
      footer={
        <div className="w-full">
          {error && (
            <p className="text-xs text-danger mb-2.5 px-1" role="alert">
              {error}
            </p>
          )}
          <Button fullWidth className="min-h-[48px]" onClick={confirm} disabled={picked.length === 0 || busy}>
            {single ? (busy ? 'Swapping…' : 'Swap') : busy ? 'Adding…' : countLabel(picked.length)}
          </Button>
        </div>
      }
    >
      <div className="sticky top-0 z-10 bg-paper-raised px-4 pt-2 pb-2">
        <label className="flex items-center gap-2 h-[42px] px-3 rounded-ctrl border border-line bg-paper focus-within:border-ink-muted transition-colors duration-150">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className="text-ink-muted shrink-0" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search exercises"
            aria-label="Search exercises"
            autoFocus={wide}
            className="flex-1 min-w-0 bg-transparent text-[15px] text-ink placeholder:text-ink-muted outline-none"
          />
        </label>
        <div className="flex gap-1.5 mt-2.5 -mx-4 px-4 overflow-x-auto scrollbar-hide">
          {(['All', ...PICKER_PARTS] as const).map((p) => {
            const on = part === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => setPart(p)}
                aria-pressed={on}
                className={`h-8 px-3 shrink-0 rounded-pill border text-[13px] whitespace-nowrap transition-colors duration-150 ${
                  on ? 'bg-ink border-ink text-ink-on' : 'border-line text-ink-soft hover:bg-paper-inset'
                }`}
              >
                {p}
              </button>
            );
          })}
        </div>
      </div>

      {loadError ? (
        <div className="px-5 pt-6 text-center">
          <p className="text-sm text-ink" role="alert">
            {loadError}
          </p>
          {onRetry && (
            <Button variant="text" size="sm" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      ) : exercises === null ? (
        <div className="px-5 pt-1">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 min-h-[54px]">
              <div className="flex-1">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-24 mt-1.5" />
              </div>
              <Skeleton className="h-[22px] w-[22px] rounded-full" />
            </div>
          ))}
        </div>
      ) : (
        <div className="divide-y divide-line-divider">
          {list.map((exercise) => {
            const on = picked.includes(exercise.id);
            // "Barbell · Legs · last time 100 × 5": the body part only under All,
            // and "Other" equipment says nothing
            const sub = [
              exercise.equipment && exercise.equipment !== 'Other' ? exercise.equipment : null,
              part === 'All' ? exercise.body_part : null,
              onCreate && !exercise.is_builtin ? 'Custom' : null,
              notes?.[exercise.id] ?? null,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <button
                key={exercise.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(exercise.id)}
                className="w-full min-h-[54px] px-5 py-2 flex items-center gap-3 text-left hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium text-ink break-words">{exercise.name}</span>
                  {sub && <span className="block text-xs text-ink-muted tabular-nums mt-px">{sub}</span>}
                </span>
                <span
                  className={`h-[22px] w-[22px] shrink-0 rounded-full flex items-center justify-center transition-colors duration-150 ${
                    on ? 'bg-ink text-ink-on' : 'border-[1.5px] border-ink-faint text-transparent'
                  }`}
                  aria-hidden="true"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                </span>
              </button>
            );
          })}
          {onCreate && (
            <button
              type="button"
              onClick={() => onCreate(query.trim())}
              className="w-full min-h-[54px] px-5 flex items-center gap-2 text-left text-[15px] font-medium text-ink hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              {query.trim() ? `Create "${query.trim()}"` : 'Create a new exercise'}
            </button>
          )}
          {list.length === 0 && (
            <p className="text-[13px] text-ink-muted text-center px-5 py-6">
              {part !== 'All'
                ? `Nothing in ${part} matches. Try All.`
                : onCreate
                  ? 'Nothing matches. Check the spelling, or create it.'
                  : 'Nothing matches. Check the spelling.'}
            </p>
          )}
        </div>
      )}
    </Sheet>
  );
}
