/**
 * The copy pickers for a client's program:
 *
 *   CopyFromClientSheet  "From a client": pick a client (this one included,
 *                        for their other programs), then tick workouts
 *   LibraryWorkoutSheet  "From your library": tick saved workouts
 *
 * Both tick any number and add them in one go. A workout whose name is
 * already in the program can't be ticked, so a program never holds two
 * workouts with the same name. Both only pick: the caller makes the copies
 * (new ids, so the originals stay with their owners) and saves them. The
 * hooks underneath also feed the Add sheet's "Another client's".
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import { DialogFrame, ListRow, PillButton, TextBox } from '@/components/training/admin/fields';
import { TickBox } from '@/components/training/TrainToday';
import { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import { db } from '@/lib/database';
import { trainingCoachDb } from '@/lib/db-training-coach';
import type { ClientProgram, ClientWorkout, Workout } from '@/types/training';
import { isLiveProgram, plural, trainingErrorMessage } from '@/utils/training';
import { distinctWorkouts, shortSpan } from '@/utils/client-program';

// ============================================
// DATA
// ============================================

export interface CoachClient {
  id: string;
  name: string;
  /** Programs they have (cancelled ones don't count) */
  programs: number;
}

/**
 * The signed-in coach's clients who have a program (everyone's for an
 * admin), A to Z, leaving out the client whose page this is. Loads once
 * `active` turns true.
 */
export function useCoachClients(active: boolean, excludeUserId: string | null) {
  const [clients, setClients] = useState<CoachClient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active || clients) return;
    let live = true;
    setError(null);
    Promise.all([trainingCoachDb.programOwners(), db.analytics.getCoachAnalytics()])
      .then(([owners, rows]) => {
        if (!live) return;
        setClients(
          rows
            .filter((r) => r.user_id !== excludeUserId && owners.has(r.user_id))
            .map((r) => ({ id: r.user_id, name: r.full_name?.trim() || r.email, programs: owners.get(r.user_id) ?? 0 }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      })
      .catch((err) => live && setError(trainingErrorMessage(err, "Couldn't load your clients.")));
    return () => {
      live = false;
    };
  }, [active, clients, excludeUserId, attempt]);

  return {
    clients,
    error,
    retry: () => {
      setClients(null);
      setAttempt((n) => n + 1);
    },
  };
}

export interface ProgramWithWorkouts {
  program: ClientProgram;
  workouts: ClientWorkout[];
}

/** A client's programs (latest first, cancelled ones left out) with their workouts */
export function useClientPrograms(clientId: string | null) {
  const [state, setState] = useState<{ id: string; list: ProgramWithWorkouts[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!clientId) return;
    let live = true;
    setError(null);
    db.training
      .listClientPrograms(clientId)
      .then(async (programs) => {
        const kept = programs.filter(isLiveProgram);
        const workouts = await Promise.all(kept.map((p) => db.training.listProgramWorkouts(p.id)));
        if (live) setState({ id: clientId, list: kept.map((program, i) => ({ program, workouts: workouts[i] })) });
      })
      .catch((err) => live && setError(trainingErrorMessage(err, "Couldn't load their programs.")));
    return () => {
      live = false;
    };
  }, [clientId, attempt]);

  return {
    programs: state && state.id === clientId ? state.list : null,
    error,
    retry: () => setAttempt((n) => n + 1),
  };
}

/** "3 Aug to 11 Oct · 4 workouts" */
export const programMeta = (p: ProgramWithWorkouts): string =>
  `${shortSpan(p.program.start_date, p.program.end_date)} · ${plural(distinctWorkouts(p.program.content) || p.workouts.length, 'workout')}`;

// ============================================
// SMALL STATES
// ============================================

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-2" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-1.5">
          <Skeleton className="h-4 w-2/5 rounded" />
          <Skeleton className="h-3 w-1/3 rounded" />
        </div>
      ))}
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="py-3" role="alert">
      <p className="text-[13px] text-danger">{message}</p>
      <button type="button" onClick={onRetry} className="mt-1 min-h-[40px] text-sm font-medium text-ink hover:text-ink-soft">
        Try again
      </button>
    </div>
  );
}

// ============================================
// TICK ROWS
// ============================================

/** A row to tick; one already in the program is greyed with "In this program" */
function PickRow({ title, meta, on, taken, onToggle }: { title: string; meta: string; on: boolean; taken: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on || taken}
      disabled={taken}
      onClick={onToggle}
      className="w-full flex items-center gap-3 min-h-[52px] py-2 px-6 text-left hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:bg-transparent"
    >
      <TickBox on={on || taken} size={18} />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-ink break-words">{title}</span>
        <span className="block text-xs text-ink-muted mt-px tabular-nums">{meta}</span>
      </span>
      {taken && <span className="text-xs text-ink-muted shrink-0">In this program</span>}
    </button>
  );
}

/** Ticks kept by id; a second workout with a ticked one's name can't be ticked too */
function useTicks<T extends { id: string; name: string }>(open: boolean, all: T[], takenNames: Set<string>) {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!open) setIds([]);
  }, [open]);
  const picked = ids.map((id) => all.find((w) => w.id === id)).filter((w): w is T => !!w);
  const pickedNames = new Set(picked.map((w) => w.name.trim().toLowerCase()));
  return {
    picked,
    isOn: (w: T) => ids.includes(w.id),
    isTaken: (w: T) => {
      const name = w.name.trim().toLowerCase();
      return takenNames.has(name) || (!ids.includes(w.id) && pickedNames.has(name));
    },
    toggle: (w: T) => setIds((prev) => (prev.includes(w.id) ? prev.filter((id) => id !== w.id) : [...prev, w.id])),
    clear: () => setIds([]),
  };
}

const addLabel = (n: number) => (n === 0 ? 'Add' : `Add ${plural(n, 'workout')}`);

// ============================================
// FROM A CLIENT
// ============================================

interface CopyFromClientSheetProps {
  open: boolean;
  /** The program being edited: its own workouts are already there, so it's left out */
  excludeProgramId?: string | null;
  /** Names already in the program, lower case */
  takenNames: Set<string>;
  onClose: () => void;
  onPick: (workouts: ClientWorkout[]) => void;
}

export default function CopyFromClientSheet({ open, excludeProgramId = null, takenNames, onClose, onPick }: CopyFromClientSheetProps) {
  const [clientId, setClientId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const { clients, error, retry } = useCoachClients(open, null);
  const { programs: allPrograms, error: programsError, retry: retryPrograms } = useClientPrograms(open ? clientId : null);
  const programs = useMemo(
    () => allPrograms?.filter((p) => p.program.id !== excludeProgramId && p.workouts.length > 0) ?? null,
    [allPrograms, excludeProgramId]
  );
  const allWorkouts = useMemo(() => (programs ?? []).flatMap((p) => p.workouts), [programs]);
  const ticks = useTicks(open && !!clientId, allWorkouts, takenNames);

  useEffect(() => {
    if (!open) {
      setClientId(null);
      setQuery('');
    }
  }, [open]);

  const client = clients?.find((c) => c.id === clientId) ?? null;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (clients ?? []).filter((c) => !q || c.name.toLowerCase().includes(q));
  }, [clients, query]);

  return (
    <DialogFrame
      open={open}
      title={client ? `${client.name}'s workouts` : 'From a client'}
      onClose={onClose}
      onBack={
        client
          ? () => {
              ticks.clear();
              setClientId(null);
            }
          : undefined
      }
      width={520}
      footer={
        client && programs && programs.length > 0 ? (
          <PillButton onPress={() => onPick(ticks.picked)} disabled={ticks.picked.length === 0}>
            {addLabel(ticks.picked.length)}
          </PillButton>
        ) : undefined
      }
    >
      {!client ? (
        error ? (
          <LoadError message={error} onRetry={retry} />
        ) : !clients ? (
          <ListSkeleton />
        ) : clients.length === 0 ? (
          <p className="py-3 text-sm text-ink-muted">No client has a program to copy from yet.</p>
        ) : (
          <div>
            {clients.length > 8 && (
              <TextBox
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search clients…"
                aria-label="Search clients"
                className="w-full mb-2"
              />
            )}
            <div className="-mx-6 divide-y divide-line-divider border-y border-line-divider">
              {shown.map((c) => (
                <ListRow key={c.id} className="!px-6" title={c.name} meta={plural(c.programs, 'program')} onPress={() => setClientId(c.id)} />
              ))}
              {shown.length === 0 && <p className="px-6 py-4 text-sm text-ink-muted">No client matches "{query.trim()}".</p>}
            </div>
          </div>
        )
      ) : programsError ? (
        <LoadError message={programsError} onRetry={retryPrograms} />
      ) : !programs ? (
        <ListSkeleton />
      ) : programs.length === 0 ? (
        <p className="py-3 text-sm text-ink-muted">No other workouts to copy.</p>
      ) : (
        <div className="space-y-5 pb-1">
          {programs.map((p) => (
            <section key={p.program.id}>
              <h3 className="text-[13px] font-semibold text-ink">{p.program.name}</h3>
              <p className="text-xs text-ink-muted tabular-nums">{programMeta(p)}</p>
              <div className="-mx-6 mt-1.5 divide-y divide-line-divider border-y border-line-divider">
                {p.workouts.map((w) => (
                  <PickRow
                    key={w.id}
                    title={w.name}
                    meta={workoutLine(w.blocks)}
                    on={ticks.isOn(w)}
                    taken={ticks.isTaken(w)}
                    onToggle={() => ticks.toggle(w)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </DialogFrame>
  );
}

// ============================================
// FROM YOUR LIBRARY
// ============================================

type Pickable = { id: string; name: string; blocks: Workout['blocks'] };

interface LibraryWorkoutSheetProps<T extends Pickable> {
  open: boolean;
  /** Names already in the program, lower case */
  takenNames: Set<string>;
  onClose: () => void;
  onPick: (workouts: T[]) => void;
  /** Another list to tick from (a client's own workouts); the library when not given */
  load?: () => Promise<T[]>;
  title?: string;
  /** What to say when the list is empty */
  empty?: string;
}

export function LibraryWorkoutSheet<T extends Pickable = Workout>({ open, takenNames, onClose, onPick, load, title, empty }: LibraryWorkoutSheetProps<T>) {
  const [workouts, setWorkouts] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const ticks = useTicks(open, workouts ?? [], takenNames);

  // Fresh each time it opens: a workout made a moment ago is there
  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(null);
    const fetchList = load ?? (() => db.training.listWorkouts() as unknown as Promise<T[]>);
    fetchList()
      .then((list) => live && setWorkouts([...list].sort((a, b) => a.name.localeCompare(b.name))))
      .catch((err) => live && setError(trainingErrorMessage(err, load ? "Couldn't load their workouts." : "Couldn't load your saved workouts.")));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, attempt]);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const q = query.trim().toLowerCase();
  const shown = (workouts ?? []).filter((w) => !q || w.name.toLowerCase().includes(q));

  return (
    <DialogFrame
      open={open}
      title={title ?? 'From your library'}
      onClose={onClose}
      width={520}
      footer={
        workouts && workouts.length > 0 ? (
          <PillButton onPress={() => onPick(ticks.picked)} disabled={ticks.picked.length === 0}>
            {addLabel(ticks.picked.length)}
          </PillButton>
        ) : undefined
      }
    >
      {error && !workouts ? (
        <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !workouts ? (
        <ListSkeleton />
      ) : workouts.length === 0 ? (
        <p className="py-3 text-sm text-ink-muted">{empty ?? 'Your library has no workouts yet.'}</p>
      ) : (
        <div>
          {workouts.length > 8 && (
            <TextBox value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search workouts…" aria-label="Search workouts" className="w-full mb-2" />
          )}
          <div className="-mx-6 divide-y divide-line-divider border-y border-line-divider">
            {shown.map((w) => (
              <PickRow key={w.id} title={w.name} meta={workoutLine(w.blocks)} on={ticks.isOn(w)} taken={ticks.isTaken(w)} onToggle={() => ticks.toggle(w)} />
            ))}
            {shown.length === 0 && <p className="px-6 py-4 text-sm text-ink-muted">No workout matches "{query.trim()}".</p>}
          </div>
        </div>
      )}
    </DialogFrame>
  );
}
