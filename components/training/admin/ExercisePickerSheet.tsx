/**
 * ExercisePickerSheet - search the library and tick one or more exercises
 * to add to a workout, in the order they're ticked. "Create new" makes a
 * custom exercise without leaving the workout.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { BodyPart, Exercise } from '@/types/training';
import { BODY_PARTS, KIND_LABELS } from '@/utils/training';

interface ExercisePickerSheetProps {
  open: boolean;
  exercises: Exercise[] | null;
  onClose: () => void;
  onPick: (picked: Exercise[]) => void;
  /** Opens the new-exercise form with what was typed */
  onCreate: (name: string) => void;
}

export default function ExercisePickerSheet({ open, exercises, onClose, onPick, onCreate }: ExercisePickerSheetProps) {
  const [query, setQuery] = useState('');
  const [part, setPart] = useState<BodyPart | 'All'>('All');
  const [picked, setPicked] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setPart('All');
      setPicked([]);
    }
  }, [open]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (exercises ?? []).filter(
      (e) => (part === 'All' || e.body_part === part) && (!q || e.name.toLowerCase().includes(q) || (e.equipment ?? '').toLowerCase().includes(q))
    );
  }, [exercises, query, part]);

  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const confirm = () => {
    const byId = new Map((exercises ?? []).map((e) => [e.id, e]));
    onPick(picked.map((id) => byId.get(id)).filter((e): e is Exercise => !!e));
  };

  return (
    <Sheet
      open={open}
      size="lg"
      title="Add exercises"
      subtitle="Tick as many as you need. They're added in the order you tick them."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button className="flex-1" onClick={confirm} disabled={picked.length === 0}>
            {picked.length === 0 ? 'Add' : `Add ${picked.length} exercise${picked.length === 1 ? '' : 's'}`}
          </Button>
        </>
      }
    >
      <div className="sticky top-0 z-10 bg-paper-raised pb-2 space-y-2">
        <div className="relative">
          <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 18a7 7 0 100-14 7 7 0 000 14z" />
          </svg>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search exercises"
            autoFocus
            className="w-full pl-9 pr-3 py-2.5 text-base border border-line-strong rounded-ctrl bg-paper-raised text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-ink-muted"
          />
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          {(['All', ...BODY_PARTS] as const).map((p) => (
            <button
              key={p}
              onClick={() => setPart(p)}
              className={`shrink-0 min-h-[32px] px-3 rounded-full text-xs font-medium border transition duration-150 ${
                part === p ? 'bg-ink text-white border-ink' : 'bg-paper-inset text-ink border-line hover:bg-paper-deep'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {exercises === null ? (
        <div className="space-y-2 pt-1">
          <Skeleton className="h-12 w-full rounded-ctrl" />
          <Skeleton className="h-12 w-full rounded-ctrl" />
          <Skeleton className="h-12 w-full rounded-ctrl" />
        </div>
      ) : (
        <div className="divide-y divide-line">
          {list.map((exercise) => {
            const order = picked.indexOf(exercise.id);
            const on = order >= 0;
            return (
              <button
                key={exercise.id}
                onClick={() => toggle(exercise.id)}
                aria-pressed={on}
                className="w-full text-left flex items-center gap-3 py-2.5 px-1 hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
              >
                <span
                  className={`h-6 w-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-semibold tabular-nums transition duration-150 ${
                    on ? 'bg-ink text-white' : 'border-[1.5px] border-line-strong'
                  }`}
                >
                  {on ? order + 1 : ''}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink break-words">{exercise.name}</span>
                  <span className="block text-xs text-ink-muted">
                    {exercise.body_part}
                    {exercise.equipment ? ` · ${exercise.equipment}` : ''} · {KIND_LABELS[exercise.kind]}
                    {!exercise.is_builtin ? ' · Custom' : ''}
                  </span>
                </span>
              </button>
            );
          })}
          <button
            onClick={() => onCreate(query.trim())}
            className="w-full text-left flex items-center gap-3 py-3 px-1 hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
          >
            <span className="h-6 w-6 shrink-0 rounded-full bg-paper-inset border border-line flex items-center justify-center text-ink-soft">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
              </svg>
            </span>
            <span className="text-sm font-medium text-ink">
              {query.trim() ? `Create "${query.trim()}"` : 'Create a new exercise'}
            </span>
          </button>
          {list.length === 0 && (
            <p className="text-xs text-ink-muted text-center py-4">Nothing matches. Check the spelling or create it.</p>
          )}
        </div>
      )}
    </Sheet>
  );
}
