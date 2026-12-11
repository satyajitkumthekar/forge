/**
 * The copy pickers for a client's program:
 *
 *   CopyFromClientSheet  "Copy from another client": pick a client, then one
 *                        of the workouts in their programs
 *   LibraryWorkoutSheet  "Copy from your library": pick a saved workout
 *
 * Both only pick. The caller makes the copy (a new id, so the original stays
 * with its owner) and saves it. The hooks underneath also feed the New
 * program dialog's "Copy another client's program".
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import { DialogFrame, ListRow, TextBox } from '@/components/training/admin/fields';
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
// COPY FROM ANOTHER CLIENT
// ============================================

interface CopyFromClientSheetProps {
  open: boolean;
  /** The client whose page this is (left out of the list) */
  excludeUserId: string;
  onClose: () => void;
  onPick: (workout: ClientWorkout, from: { clientName: string; programName: string }) => void;
}

export default function CopyFromClientSheet({ open, excludeUserId, onClose, onPick }: CopyFromClientSheetProps) {
  const [clientId, setClientId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const { clients, error, retry } = useCoachClients(open, excludeUserId);
  const { programs, error: programsError, retry: retryPrograms } = useClientPrograms(open ? clientId : null);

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
      title={client ? `${client.name}'s workouts` : 'Copy from another client'}
      subtitle={client ? 'Pick one to copy. Theirs stays as it is.' : 'Pick a client, then one of their workouts.'}
      onClose={onClose}
      onBack={client ? () => setClientId(null) : undefined}
      width={520}
    >
      {!client ? (
        error ? (
          <LoadError message={error} onRetry={retry} />
        ) : !clients ? (
          <ListSkeleton />
        ) : clients.length === 0 ? (
          <p className="py-3 text-sm text-ink-muted">None of your other clients has a program yet.</p>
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
      ) : programs.every((p) => p.workouts.length === 0) ? (
        <p className="py-3 text-sm text-ink-muted">Their programs have no workouts to copy.</p>
      ) : (
        <div className="space-y-5 pb-1">
          {programs
            .filter((p) => p.workouts.length > 0)
            .map((p) => (
              <section key={p.program.id}>
                <h3 className="text-[13px] font-semibold text-ink">{p.program.name}</h3>
                <p className="text-xs text-ink-muted tabular-nums">{programMeta(p)}</p>
                <div className="-mx-6 mt-1.5 divide-y divide-line-divider border-y border-line-divider">
                  {p.workouts.map((w) => (
                    <ListRow
                      key={w.id}
                      className="!px-6"
                      title={w.name}
                      meta={workoutLine(w.blocks)}
                      onPress={() => onPick(w, { clientName: client.name, programName: p.program.name })}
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
// COPY FROM YOUR LIBRARY
// ============================================

interface LibraryWorkoutSheetProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onPick: (workout: Workout) => void;
}

export function LibraryWorkoutSheet({
  open,
  title = 'Copy from your library',
  subtitle = 'The copy is theirs. Your library workout stays as it is.',
  onClose,
  onPick,
}: LibraryWorkoutSheetProps) {
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open || workouts) return;
    let live = true;
    setError(null);
    db.training
      .listWorkouts()
      .then((list) => live && setWorkouts([...list].sort((a, b) => a.name.localeCompare(b.name))))
      .catch((err) => live && setError(trainingErrorMessage(err, "Couldn't load your saved workouts.")));
    return () => {
      live = false;
    };
  }, [open, workouts, attempt]);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const q = query.trim().toLowerCase();
  const shown = (workouts ?? []).filter((w) => !q || w.name.toLowerCase().includes(q));

  return (
    <DialogFrame open={open} title={title} subtitle={subtitle} onClose={onClose} width={520}>
      {error ? (
        <LoadError
          message={error}
          onRetry={() => {
            setWorkouts(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : !workouts ? (
        <ListSkeleton />
      ) : workouts.length === 0 ? (
        <p className="py-3 text-sm text-ink-muted">Your library has no workouts yet. Build one under Library.</p>
      ) : (
        <div>
          {workouts.length > 8 && (
            <TextBox value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search workouts…" aria-label="Search workouts" className="w-full mb-2" />
          )}
          <div className="-mx-6 divide-y divide-line-divider border-y border-line-divider">
            {shown.map((w) => (
              <ListRow key={w.id} className="!px-6" title={w.name} meta={workoutLine(w.blocks)} onPress={() => onPick(w)} />
            ))}
            {shown.length === 0 && <p className="px-6 py-4 text-sm text-ink-muted">No workout matches "{query.trim()}".</p>}
          </div>
        </div>
      )}
    </DialogFrame>
  );
}

