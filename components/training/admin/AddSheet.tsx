/**
 * AddSheet - the one way a coach adds anything to a client.
 *
 *   Workout | Habit | Program
 *   What      new, one from your library, one of the client's own, or
 *             another client's
 *   Starts    the day
 *   Repeat    (workout, habit) does not repeat, or every week on chosen
 *             days for a number of weeks
 *
 * Whatever it starts from, the client gets their own copy, and adding never
 * ends or removes anything they already have. A program is a saved stack of
 * repeats, so it has no repeat of its own.
 *
 * From the library (`preset`) the thing is fixed and it asks for the client.
 */

import React, { useEffect, useMemo, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import { Skeleton } from '@/components/ui/Skeleton';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import { LoadError, programMeta, useClientPrograms, useCoachClients } from '@/components/training/admin/CopyFromClientSheet';
import {
  DateField,
  DayToggles,
  DialogFrame,
  ErrorLine,
  FieldLabel,
  NumBox,
  PillButton,
  PlusIcon,
  SelectBox,
  TextBox,
  TextButton,
} from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import type { AddHabitSource, AddWorkoutSource, LibraryHabit, Program, Repeat, Workout, WorkoutDraft } from '@/types/training';
import { newUuid } from '@/utils/training-habits';
import { addDays, isLiveProgram, plural, programWeeks, trainingErrorMessage } from '@/utils/training';
import { coachBlocks, copyProgram, distinctWorkouts, draftOf, shortSpan } from '@/utils/client-program';

export interface ClientOption {
  id: string;
  name: string;
}

export type AddKind = 'workout' | 'habit' | 'program';

/** A fixed thing from the library: the sheet then only asks who and when */
export type AddPreset = { kind: 'workout'; workout: Workout } | { kind: 'habit'; habit: LibraryHabit } | { kind: 'program'; program: Program };

interface AddSheetProps {
  open: boolean;
  today: string;
  /** Fixed client (their training page) */
  client?: ClientOption | null;
  /** Choices when no client is fixed (from the library) */
  clients?: ClientOption[];
  preset?: AddPreset | null;
  /** The day to start on (the calendar's selected day); today otherwise */
  start?: string | null;
  onClose: () => void;
  /** Saved: `message` says what happened, for a toast */
  onDone: (result: { client: ClientOption; kind: AddKind; message: string; clientProgramId?: string }) => void;
  /** "New program": open the program editor starting on this day */
  onBuildProgram?: (start: string) => void;
}

type From = 'new' | 'library' | 'own' | 'other';
interface Pick {
  from: From;
  id: string;
}
interface Row {
  id: string;
  name: string;
  meta?: string;
}

const WORKOUT_AHEAD = 62;
const PROGRAM_AHEAD = 366;
const MAX_WEEKS: Record<AddKind, number> = { workout: 26, habit: 52, program: 0 };

/** Loads once `active` turns true, again when `key` changes */
function useLoad<T>(active: boolean, key: string, load: () => Promise<T>, fallback: string) {
  const [state, setState] = useState<{ key: string; data: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setError(null);
    load()
      .then((data) => live && setState({ key, data }))
      .catch((err) => live && setError(trainingErrorMessage(err, fallback)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, attempt]);
  return { data: state && state.key === key ? state.data : null, error, retry: () => setAttempt((n) => n + 1) };
}

const isoWeekday = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
};

const uniqueByName = <T extends { name: string }>(list: T[]): T[] => {
  const seen = new Set<string>();
  return list.filter((item) => {
    const key = item.name.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export default function AddSheet({ open, today, client, clients = [], preset, start: givenStart, onClose, onDone, onBuildProgram }: AddSheetProps) {
  const [kind, setKind] = useState<AddKind>(preset?.kind ?? 'workout');
  const [clientId, setClientId] = useState(client?.id ?? '');
  const [pick, setPick] = useState<Pick | null>(null);
  const [newWorkout, setNewWorkout] = useState<WorkoutDraft | null>(null);
  const [building, setBuilding] = useState(false);
  const [habitName, setHabitName] = useState('');
  /** What this client's copy of the picked workout will be called */
  const [workoutName, setWorkoutName] = useState('');
  const [otherId, setOtherId] = useState('');
  const [start, setStart] = useState(givenStart ?? today);
  const [repeatOn, setRepeatOn] = useState(false);
  const [days, setDays] = useState<boolean[]>(Array(7).fill(false));
  const [weeks, setWeeks] = useState('8');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh every time it opens
  useEffect(() => {
    if (!open) return;
    setKind(preset?.kind ?? 'workout');
    setClientId(client?.id ?? '');
    setPick(null);
    setNewWorkout(null);
    setBuilding(false);
    setHabitName('');
    setWorkoutName(preset?.kind === 'workout' ? preset.workout.name : '');
    setOtherId('');
    setStart(givenStart && givenStart >= today ? givenStart : today);
    setRepeatOn(false);
    setDays(Array(7).fill(false));
    setWeeks('8');
    setBusy(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chosenClient = client ?? clients.find((c) => c.id === clientId) ?? null;
  const firstName = chosenClient?.name.split(' ')[0] ?? 'the client';
  const listing = open && !preset && !!client;
  const ownId = client?.id ?? '';

  // What there is to pick from, loaded as each kind is first shown
  const libWorkouts = useLoad(listing && kind === 'workout', 'w', () => db.training.listWorkouts(), "Couldn't load your workouts.");
  const libHabits = useLoad(listing && kind === 'habit', 'h', () => db.training.listHabits(), "Couldn't load your habits.");
  const libPrograms = useLoad(listing && kind === 'program', 'p', () => db.training.listPrograms(), "Couldn't load your programs.");
  const ownWorkouts = useLoad(listing && kind === 'workout', `w:${ownId}`, () => db.training.listClientWorkouts(ownId), "Couldn't load their workouts.");
  const ownPrograms = useLoad(listing && kind !== 'workout', `p:${ownId}`, () => db.training.listClientPrograms(ownId), "Couldn't load their programs.");
  const ownHabits = useLoad(
    listing && kind === 'habit',
    `h:${ownId}`,
    () => db.training.listClientHabits(ownId, addDays(today, -365), addDays(today, 400)),
    "Couldn't load their habits."
  );
  const otherList = useCoachClients(listing, ownId || null);
  const otherPrograms = useClientPrograms(listing && otherId ? otherId : null);
  const otherHabits = useLoad(
    listing && kind === 'habit' && !!otherId,
    `oh:${otherId}`,
    () => db.training.listClientHabits(otherId, addDays(today, -365), addDays(today, 400)),
    "Couldn't load their habits."
  );

  const rows = useMemo((): Record<Exclude<From, 'new'>, Row[] | null> => {
    const programHabits = (list: { content: Program['content'] }[]) => list.flatMap((p) => (p.content.habits ?? []).map((h) => ({ name: h.name })));
    if (kind === 'workout') {
      return {
        library: libWorkouts.data && [...libWorkouts.data].sort((a, b) => a.name.localeCompare(b.name)).map((w) => ({ id: w.id, name: w.name, meta: workoutLine(w.blocks) })),
        own: ownWorkouts.data && uniqueByName(ownWorkouts.data).map((w) => ({ id: w.id, name: w.name, meta: workoutLine(w.blocks) })),
        other:
          otherPrograms.programs &&
          uniqueByName(otherPrograms.programs.flatMap((p) => p.workouts)).map((w) => ({ id: w.id, name: w.name, meta: workoutLine(w.blocks) })),
      };
    }
    if (kind === 'habit') {
      const names = (list: { name: string }[]) => uniqueByName(list).map((h) => ({ id: h.name, name: h.name }));
      return {
        library: libHabits.data && libHabits.data.map((h) => ({ id: h.id, name: h.name })),
        own: ownPrograms.data && ownHabits.data && names([...ownHabits.data, ...programHabits(ownPrograms.data.filter(isLiveProgram))]),
        other: otherPrograms.programs && otherHabits.data && names([...otherHabits.data, ...programHabits(otherPrograms.programs.map((p) => p.program))]),
      };
    }
    return {
      library:
        libPrograms.data &&
        [...libPrograms.data]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((p) => ({ id: p.id, name: p.name, meta: `${plural(programWeeks(p.content), 'week')} · ${plural(distinctWorkouts(p.content), 'workout')}` })),
      own: ownPrograms.data && ownPrograms.data.filter(isLiveProgram).map((p) => ({ id: p.id, name: p.name, meta: shortSpan(p.start_date, p.end_date) })),
      other: otherPrograms.programs && otherPrograms.programs.map((p) => ({ id: p.program.id, name: p.program.name, meta: programMeta(p) })),
    };
  }, [kind, libWorkouts.data, libHabits.data, libPrograms.data, ownWorkouts.data, ownPrograms.data, ownHabits.data, otherPrograms.programs, otherHabits.data]);

  const maxStart = addDays(today, kind === 'program' ? PROGRAM_AHEAD : WORKOUT_AHEAD);
  const validStart = start >= today && start <= maxStart;
  const maxWeeks = MAX_WEEKS[kind];
  const weeksNumber = /^\d{1,2}$/.test(weeks.trim()) ? Number(weeks.trim()) : 0;
  const repeating = kind !== 'program' && repeatOn;
  const validRepeat = !repeating || (days.some(Boolean) && weeksNumber >= 1 && weeksNumber <= maxWeeks);
  const hasPick = preset ? true : kind === 'habit' && pick?.from === 'new' ? habitName.trim().length > 0 : !!pick;

  // The workout that was picked from a list (not one built here), which can be renamed for this client
  const pickedWorkout: { name: string; instructions: string | null; blocks: Workout['blocks'] } | null =
    kind !== 'workout'
      ? null
      : preset?.kind === 'workout'
        ? preset.workout
        : pick?.from === 'library'
          ? libWorkouts.data?.find((w) => w.id === pick.id) ?? null
          : pick?.from === 'own'
            ? ownWorkouts.data?.find((w) => w.id === pick.id) ?? null
            : pick?.from === 'other'
              ? otherPrograms.programs?.flatMap((p) => p.workouts).find((w) => w.id === pick.id) ?? null
              : null;
  const cleanName = workoutName.trim().replace(/\s+/g, ' ');
  const renamed = !!pickedWorkout && cleanName !== pickedWorkout.name.trim().replace(/\s+/g, ' ');
  const ready = !!chosenClient && hasPick && validStart && validRepeat && (!pickedWorkout || cleanName.length > 0);

  const changeKind = (next: string) => {
    setKind(next as AddKind);
    setPick(null);
    setError(null);
    const max = addDays(today, next === 'program' ? PROGRAM_AHEAD : WORKOUT_AHEAD);
    if (start > max) setStart(max);
  };

  const turnRepeat = (on: boolean) => {
    setRepeatOn(on);
    // Starts on the weekday of the first day
    if (on && !days.some(Boolean)) setDays(Array.from({ length: 7 }, (_, i) => i + 1 === isoWeekday(start)));
  };

  const submit = async () => {
    if (!chosenClient || !ready) return;
    const repeat: Repeat | null = repeating ? { days: days.flatMap((on, i) => (on ? [i + 1] : [])), weeks: weeksNumber } : null;
    const from = preset ? 'library' : (pick as Pick).from;
    const id = preset ? '' : (pick as Pick).id;
    if (kind === 'program' && from === 'new') {
      onBuildProgram?.(start);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (kind === 'workout') {
        let source: AddWorkoutSource;
        let name: string;
        if (renamed && pickedWorkout) {
          // Under a new name it is this client's own workout
          source = { draft: { name: cleanName, instructions: pickedWorkout.instructions, blocks: coachBlocks(pickedWorkout.blocks) }, as: 'coach' };
          name = cleanName;
        } else if (preset?.kind === 'workout') {
          source = { workout_id: preset.workout.id, as: 'coach' };
          name = preset.workout.name;
        } else if (from === 'new' && newWorkout) {
          source = { draft: { name: newWorkout.name, instructions: newWorkout.instructions, blocks: newWorkout.blocks }, as: 'coach' };
          name = newWorkout.name;
        } else if (from === 'library') {
          source = { workout_id: id, as: 'coach' };
          name = libWorkouts.data?.find((w) => w.id === id)?.name ?? 'Workout';
        } else if (from === 'own') {
          source = { client_workout_id: id, as: 'coach' };
          name = ownWorkouts.data?.find((w) => w.id === id)?.name ?? 'Workout';
        } else {
          const theirs = otherPrograms.programs?.flatMap((p) => p.workouts).find((w) => w.id === id);
          if (!theirs) throw new Error('Pick a workout to add.');
          const draft = draftOf(theirs);
          source = { draft: { name: draft.name, instructions: draft.instructions, blocks: draft.blocks }, as: 'coach' };
          name = draft.name;
        }
        const added = await db.training.addWorkoutToDay(chosenClient.id, start, source, today, repeat);
        const count = added.repeat_count ?? 1;
        onDone({ client: chosenClient, kind, message: `${name} added to ${firstName}'s calendar${count > 1 ? ` on ${count} days` : ''}` });
      } else if (kind === 'habit') {
        let source: AddHabitSource;
        let name: string;
        if (preset?.kind === 'habit') {
          source = { habit_id: preset.habit.id, as: 'coach' };
          name = preset.habit.name;
        } else if (from === 'library') {
          source = { habit_id: id, as: 'coach' };
          name = libHabits.data?.find((h) => h.id === id)?.name ?? 'Habit';
        } else {
          name = (from === 'new' ? habitName : id).trim().replace(/\s+/g, ' ');
          source = { name, as: 'coach' };
        }
        await db.training.addHabit(chosenClient.id, source, start, repeat, today);
        onDone({ client: chosenClient, kind, message: `${name} added for ${firstName}` });
      } else {
        const library = preset?.kind === 'program' ? preset.program : from === 'library' ? libPrograms.data?.find((p) => p.id === id) : null;
        if (library) {
          const result = await db.training.assign(chosenClient.id, library.id, start, today);
          onDone({ client: chosenClient, kind, message: `${library.name} is on ${firstName}'s calendar`, clientProgramId: result.client_program_id });
        } else {
          // One of their own again, or another client's: a copy with new ids
          const own = from === 'own' ? ownPrograms.data?.find((p) => p.id === id) : null;
          const theirs = from === 'other' ? otherPrograms.programs?.find((p) => p.program.id === id) : null;
          const program = own ?? theirs?.program;
          if (!program) throw new Error('Pick a program to add.');
          const workouts = theirs ? theirs.workouts : await db.training.listProgramWorkouts(program.id);
          const copy = copyProgram(program.content, workouts, newUuid);
          const result = await db.training.createClientProgram(
            chosenClient.id,
            // Notes written for another client stay with them
            { name: program.name, notes: own ? program.notes : null, start, content: copy.content, workouts: copy.workouts },
            today
          );
          onDone({ client: chosenClient, kind, message: `${program.name} is on ${firstName}'s calendar`, clientProgramId: result.client_program_id });
        }
      }
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't add it. Try again."));
      setBusy(false);
    }
  };

  const noun = kind === 'workout' ? 'workout' : kind === 'habit' ? 'habit' : 'program';
  const presetName = preset ? (preset.kind === 'workout' ? preset.workout.name : preset.kind === 'habit' ? preset.habit.name : preset.program.name) : '';
  // A list with nothing in it is left out, label and all
  const nothing = (list: Row[] | null, loadError: string | null) => !loadError && list !== null && list.length === 0;
  const libraryError = kind === 'workout' ? libWorkouts.error : kind === 'habit' ? libHabits.error : libPrograms.error;
  const ownError = kind === 'workout' ? ownWorkouts.error : kind === 'habit' ? ownHabits.error ?? ownPrograms.error : ownPrograms.error;
  const group = (from: Exclude<From, 'new'>, list: Row[] | null, loadError: string | null, retry: () => void, empty: string) => (
    from !== 'other' && nothing(list, loadError) ? null : <RowGroup
      rows={list}
      error={loadError}
      onRetry={retry}
      empty={empty}
      value={pick?.from === from ? pick.id : ''}
      onPick={(id) => {
        setPick({ from, id });
        if (kind === 'workout') setWorkoutName(list?.find((r) => r.id === id)?.name ?? '');
        setError(null);
      }}
      disabled={busy}
    />
  );

  return (
    <>
      <DialogFrame
        open={open && !building}
        title={preset ? `Add ${presetName} to a client` : `Add for ${firstName}`}
        onClose={onClose}
        busy={busy}
        footer={
          <>
            <TextButton onPress={onClose} disabled={busy}>
              Cancel
            </TextButton>
            <PillButton onPress={submit} disabled={busy || !ready}>
              {busy ? 'Adding…' : kind === 'program' && pick?.from === 'new' ? 'Continue' : 'Add'}
            </PillButton>
          </>
        }
      >
        <div className="space-y-5 pb-1">
          {!preset && (
            <SegmentedControl
              size="md"
              options={[
                { value: 'workout', label: 'Workout' },
                { value: 'habit', label: 'Habit' },
                { value: 'program', label: 'Program' },
              ]}
              value={kind}
              onChange={changeKind}
            />
          )}

          {!client && (
            <SelectBox id="add-client" label="Client" value={clientId} onChange={(e) => setClientId(e.target.value)} disabled={busy}>
              <option value="">{clients.length ? 'Choose a client' : 'No clients yet'}</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectBox>
          )}

          {!preset && client && (
            <div>
              {/* New */}
              {kind === 'habit' ? (
                <TextBox
                  value={habitName}
                  onChange={(e) => {
                    setHabitName(e.target.value);
                    setPick(e.target.value.trim() ? { from: 'new', id: 'new' } : null);
                    setError(null);
                  }}
                  onFocus={() => habitName.trim() && setPick({ from: 'new', id: 'new' })}
                  maxLength={60}
                  placeholder="New habit…"
                  aria-label="New habit"
                  disabled={busy}
                  className={`w-full ${pick?.from === 'new' ? '!border-ink' : ''}`}
                />
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={pick?.from === 'new'}
                  onClick={() => {
                    setError(null);
                    if (kind === 'workout') setBuilding(true);
                    else setPick({ from: 'new', id: 'new' });
                  }}
                  className={`w-full min-h-[46px] flex items-center gap-2.5 px-4 rounded-[14px] border text-left text-sm font-medium text-ink transition-colors duration-150 ${
                    pick?.from === 'new' ? 'border-ink bg-paper' : 'border-line hover:bg-paper-inset/60'
                  }`}
                >
                  <PlusIcon />
                  <span className="flex-1 min-w-0 truncate">
                    {kind === 'workout' ? (newWorkout ? newWorkout.name : 'New workout') : 'New program'}
                  </span>
                  {kind === 'workout' && newWorkout && <span className="text-xs font-normal text-ink-muted tabular-nums">{workoutLine(newWorkout.blocks)}</span>}
                  {pick?.from === 'new' && <Tick />}
                </button>
              )}

              {!nothing(rows.library, libraryError) && <GroupLabel>Your library</GroupLabel>}
              {kind === 'workout' && group('library', rows.library, libWorkouts.error, libWorkouts.retry, 'Your library has no workouts yet.')}
              {kind === 'habit' && group('library', rows.library, libHabits.error, libHabits.retry, 'Your library has no habits yet.')}
              {kind === 'program' && group('library', rows.library, libPrograms.error, libPrograms.retry, 'Your library has no programs yet.')}

              {!nothing(rows.own, ownError) && <GroupLabel>{firstName}'s</GroupLabel>}
              {kind === 'workout' && group('own', rows.own, ownWorkouts.error, ownWorkouts.retry, `${firstName} has no workouts yet.`)}
              {kind === 'habit' && group('own', rows.own, ownHabits.error ?? ownPrograms.error, () => (ownHabits.retry(), ownPrograms.retry()), `${firstName} has no habits yet.`)}
              {kind === 'program' && group('own', rows.own, ownPrograms.error, ownPrograms.retry, `${firstName} has had no programs yet.`)}

              {!(otherList.clients && otherList.clients.length === 0 && !otherList.error) && <GroupLabel>Another client's</GroupLabel>}
              {otherList.error ? (
                <LoadError message={otherList.error} onRetry={otherList.retry} />
              ) : !otherList.clients ? (
                <Skeleton className="h-10 w-full rounded-[10px]" />
              ) : otherList.clients.length === 0 ? null : (
                <SelectBox
                  id="add-other-client"
                  aria-label="Another client"
                  value={otherId}
                  onChange={(e) => {
                    setOtherId(e.target.value);
                    if (pick?.from === 'other') setPick(null);
                  }}
                  disabled={busy}
                >
                  <option value="">Choose a client</option>
                  {otherList.clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </SelectBox>
              )}
              {otherId && (
                <div className="mt-2">
                  {group(
                    'other',
                    rows.other,
                    otherPrograms.error ?? (kind === 'habit' ? otherHabits.error : null),
                    () => (otherPrograms.retry(), otherHabits.retry()),
                    `They have no ${noun}s to copy.`
                  )}
                </div>
              )}
            </div>
          )}

          {pickedWorkout && (
            <div className="animate-fade-in">
              <FieldLabel htmlFor="add-workout-name">Name</FieldLabel>
              <TextBox
                id="add-workout-name"
                value={workoutName}
                onChange={(e) => {
                  setWorkoutName(e.target.value);
                  setError(null);
                }}
                maxLength={80}
                disabled={busy}
                className="w-full"
              />
            </div>
          )}

          <div className="flex flex-wrap gap-x-8 gap-y-4">
            <div>
              <FieldLabel htmlFor="add-start">{kind === 'program' || repeating ? 'Starts' : 'Day'}</FieldLabel>
              <DateField id="add-start" value={start} onChange={setStart} min={today} max={maxStart} today={today} disabled={busy} />
            </div>
            {kind !== 'program' && (
              <div className="min-w-[180px]">
                <SelectBox id="add-repeat" label="Repeat" value={repeatOn ? 'weekly' : 'none'} onChange={(e) => turnRepeat(e.target.value === 'weekly')} disabled={busy}>
                  <option value="none">Does not repeat</option>
                  <option value="weekly">Every week</option>
                </SelectBox>
              </div>
            )}
          </div>

          {repeating && (
            <div className="flex items-center flex-wrap gap-x-4 gap-y-2 animate-fade-in">
              <DayToggles on={days} onToggle={(d) => setDays((prev) => prev.map((on, i) => (i === d ? !on : on)))} label="Repeat on" disabled={busy} />
              <span className="flex items-center gap-2 text-sm text-ink-soft">
                for
                <NumBox value={weeks} onChange={setWeeks} aria-label="Weeks" maxLength={2} disabled={busy} />
                weeks
              </span>
            </div>
          )}

          <ErrorLine>
            {error ?? (repeating && !validRepeat ? (days.some(Boolean) ? `Repeat for 1 to ${maxWeeks} weeks.` : 'Pick at least one day to repeat on.') : null)}
          </ErrorLine>
        </div>
      </DialogFrame>

      {building && (
        <WorkoutBuilder
          target={{
            kind: 'client',
            workout: newWorkout,
            clientName: firstName,
            saveLabel: 'Done',
            commit: async (draft) => {
              setNewWorkout(draft);
              setPick({ from: 'new', id: 'new' });
            },
          }}
          today={today}
          onClose={() => setBuilding(false)}
          onSaved={() => setBuilding(false)}
        />
      )}
    </>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return <div className="mt-4 mb-1.5 text-xs text-ink-muted">{children}</div>;
}

function Tick() {
  return (
    <svg className="w-4 h-4 text-ink shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** A short list to pick one from: the chosen row is tinted with a tick */
function RowGroup({
  rows,
  error,
  onRetry,
  empty,
  value,
  onPick,
  disabled,
}: {
  rows: Row[] | null;
  error: string | null;
  onRetry: () => void;
  empty: string;
  value: string;
  onPick: (id: string) => void;
  disabled?: boolean;
}) {
  if (error) return <LoadError message={error} onRetry={onRetry} />;
  if (!rows) return <Skeleton className="h-12 w-full rounded-[14px]" />;
  if (rows.length === 0) return <p className="text-[13px] text-ink-muted">{empty}</p>;
  return (
    <div className="rounded-[14px] border border-line divide-y divide-line-divider max-h-[168px] overflow-y-auto" role="radiogroup">
      {rows.map((r) => {
        const on = r.id === value;
        return (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onPick(r.id)}
            className={`w-full min-h-[44px] flex items-center gap-3 px-4 py-1.5 text-left transition-colors duration-150 first:rounded-t-[14px] last:rounded-b-[14px] ${
              on ? 'bg-paper' : 'hover:bg-paper-inset/60'
            }`}
          >
            <span className="min-w-0 flex-1 text-sm text-ink truncate">{r.name}</span>
            {r.meta && <span className="shrink-0 text-xs text-ink-muted tabular-nums">{r.meta}</span>}
            {on && <Tick />}
          </button>
        );
      })}
    </div>
  );
}
