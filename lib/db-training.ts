/**
 * Training data layer, exposed as `db.training` (lib/database.ts).
 * ABSTRACTION: screens never call Supabase directly.
 *
 * Clients' programs, workouts, calendars, logs and habit ticks only ever change
 * through the training_* server functions, which check the caller and keep the
 * rules (supabase/migrations/20261209_training.sql, 20261211_client_programs.sql).
 * They are read through those functions or directly under row-level rules (a
 * client reads their own rows, staff their clients'). The library tables
 * (exercises, workouts, programs) are written directly by staff under
 * row-level rules. Cardio is the one thing a client writes to a table: their
 * own day's minutes.
 *
 * Every call throws on failure; callers show the error (no hidden retries).
 */

import { supabase } from './supabase';
import type {
  AddHabitSource,
  AddWorkoutSource,
  AssignPreview,
  AssignResult,
  BodyPart,
  ClientProgram,
  ClientProgramChangePreview,
  ClientHabit,
  ClientProgramChangeResult,
  ClientRepeats,
  ClientWorkout,
  Equipment,
  Exercise,
  ExerciseKind,
  HabitTick,
  LibraryHabit,
  LoggedSet,
  NewClientProgramPreview,
  NewClientProgramResult,
  Program,
  ProgramAsTemplateResult,
  ProgramContent,
  Repeat,
  SessionSummary,
  TrainingProgress,
  TrainingRange,
  TrainingSession,
  WeekTrainingMarker,
  Workout,
  WorkoutBlock,
  WorkoutDraft,
} from '../types/training';

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export interface ExerciseInput {
  name: string;
  kind: ExerciseKind;
  body_part: BodyPart;
  equipment: Equipment | null;
  instructions: string | null;
}

export interface WorkoutInput {
  name: string;
  instructions: string | null;
  blocks: WorkoutBlock[];
}

export interface ProgramInput {
  name: string;
  notes: string | null;
  content: ProgramContent;
}

/** A client's own program as the program editor sends it */
export interface ClientProgramInput {
  name: string;
  notes: string | null;
  /** First day. It can change only before the program starts. */
  start: string;
  /** Days point at the ids in `workouts`; habits as { key, name, days }
   *  (running ones only: editableHabits() in utils/training-habits.ts) */
  content: ProgramContent;
  /** Every workout the program keeps, unchanged ones too. New ones get a
   *  fresh uuid (newUuid()). */
  workouts: WorkoutDraft[];
}

const nowIso = () => new Date().toISOString();

/** training_save_client_program: create (programId null) or change a client's program */
const saveClientProgram = <T>(
  programId: string | null,
  userId: string | null,
  input: ClientProgramInput,
  expectedUpdatedAt: string | null,
  today: string,
  dryRun: boolean
): Promise<T> =>
  rpc<T>('training_save_client_program', {
    p_program_id: programId,
    p_user_id: userId,
    p_name: input.name,
    p_notes: input.notes,
    p_start: input.start,
    p_content: input.content,
    p_workouts: input.workouts,
    p_expected_updated_at: expectedUpdatedAt,
    p_today: today,
    p_dry_run: dryRun,
  });

const CLIENT_PROGRAM_COLUMNS = 'id, program_id, name, notes, content, start_date, end_date, updated_at';
const CLIENT_WORKOUT_COLUMNS =
  'id, user_id, client_program_id, name, instructions, blocks, source_workout_id, created_by, created_at, updated_at';
const SESSION_SUMMARY_COLUMNS =
  'id, user_id, client_program_id, client_workout_id, workout_id, origin, name, planned_date, session_date, ' +
  'week_number, phase_index, status, removed_by, training_sets(count)';

type SessionSummaryRow = Omit<SessionSummary, 'removed_by_client' | 'set_count'> & {
  user_id: string;
  removed_by: string | null;
  training_sets: { count: number }[] | null;
};

export const trainingDb = {
  // ============================================
  // READS (a client for themself, staff for their clients)
  // ============================================

  /** Whether the signed-in user has ever had a program or a workout (shows the Train tab) */
  hasTraining: (): Promise<boolean> => rpc<boolean>('training_has_training'),

  /** Programs, workouts (with logged sets and last-time numbers), cardio and
   *  habits with their ticks, up to 62 days */
  getRange: (userId: string, from: string, to: string): Promise<TrainingRange> =>
    rpc<TrainingRange>('training_get_range', { p_user_id: userId, p_from: from, p_to: to }),

  getSession: (sessionId: string): Promise<TrainingSession | null> =>
    rpc<TrainingSession | null>('training_get_session', { p_session_id: sessionId }),

  /** Every exercise logged, with the numbers at the top of Progress (stats) */
  progress: (userId: string, today: string): Promise<TrainingProgress> =>
    rpc<TrainingProgress>('training_progress', { p_user_id: userId, p_today: today }),

  /** Staff: one row per client-day with training or cardio in the week */
  weekMarkers: async (weekStart: string): Promise<WeekTrainingMarker[]> =>
    (await rpc<WeekTrainingMarker[] | null>('training_week_markers', { p_week_start: weekStart })) ?? [],

  /** All of a client's programs, latest start first. Cancelled ones too (end
   *  before start): filter with isLiveProgram. */
  listClientPrograms: async (userId: string): Promise<ClientProgram[]> => {
    const { data, error } = await supabase
      .from('client_programs')
      .select(CLIENT_PROGRAM_COLUMNS)
      .eq('user_id', userId)
      .order('start_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as ClientProgram[];
  },

  /** One program as it is now (fresh updated_at), or null when it's gone */
  getClientProgram: async (id: string): Promise<ClientProgram | null> => {
    const { data, error } = await supabase.from('client_programs').select(CLIENT_PROGRAM_COLUMNS).eq('id', id).maybeSingle();
    if (error) throw error;
    return (data ?? null) as ClientProgram | null;
  },

  /** A client program's own workouts (what its days point at, and any extra
   *  ones it holds) */
  listProgramWorkouts: async (clientProgramId: string): Promise<ClientWorkout[]> => {
    const { data, error } = await supabase
      .from('client_workouts')
      .select(CLIENT_WORKOUT_COLUMNS)
      .eq('client_program_id', clientProgramId)
      .order('created_at')
      .order('id');
    if (error) throw error;
    return (data ?? []) as ClientWorkout[];
  },

  /** The workouts a client saved ("Saved by you"), A to Z */
  listSavedWorkouts: async (userId: string): Promise<ClientWorkout[]> => {
    const { data, error } = await supabase
      .from('client_workouts')
      .select(CLIENT_WORKOUT_COLUMNS)
      .eq('user_id', userId)
      .is('client_program_id', null)
      .order('name');
    if (error) throw error;
    return (data ?? []) as ClientWorkout[];
  },

  /** Habit ticks between two days (any length; getRange carries its own) */
  habitTicks: async (userId: string, from: string, to: string): Promise<HabitTick[]> => {
    const { data, error } = await supabase
      .from('habit_logs')
      .select('client_program_id, habit_key, client_habit_id, log_date')
      .eq('user_id', userId)
      .gte('log_date', from)
      .lte('log_date', to)
      .order('log_date');
    if (error) throw error;
    return (data ?? []) as HabitTick[];
  },

  /** Light rows for a month (or any range) by the day they're on: no blocks
   *  or history, just how many sets were logged */
  monthSessions: async (userId: string, from: string, to: string): Promise<SessionSummary[]> => {
    const { data, error } = await supabase
      .from('training_sessions')
      .select(SESSION_SUMMARY_COLUMNS)
      .eq('user_id', userId)
      .gte('session_date', from)
      .lte('session_date', to)
      .order('session_date')
      .order('created_at');
    if (error) throw error;
    return ((data ?? []) as unknown as SessionSummaryRow[]).map(({ user_id, removed_by, training_sets, ...row }) => ({
      ...row,
      removed_by_client: row.status === 'removed' && removed_by === user_id,
      set_count: training_sets?.[0]?.count ?? 0,
    }));
  },

  // ============================================
  // CLIENT ACTIONS (staff may move, remove and restore too)
  // ============================================

  moveSession: (sessionId: string, newDate: string, today: string): Promise<void> =>
    rpc<void>('training_move_session', { p_session_id: sessionId, p_new_date: newDate, p_today: today }),

  removeSession: (sessionId: string): Promise<void> =>
    rpc<void>('training_remove_session', { p_session_id: sessionId }),

  restoreSession: (sessionId: string): Promise<void> =>
    rpc<void>('training_restore_session', { p_session_id: sessionId }),

  /** Save one set (insert or replace); the exercise comes from the workout
   *  itself. Returns the set as stored (fields that don't fit the kind dropped). */
  logSet: (
    sessionId: string,
    blockKey: string,
    setIndex: number,
    set: { reps: number | null; weight_kg: number | null; seconds: number | null },
    today: string
  ): Promise<LoggedSet> =>
    rpc<LoggedSet>('training_log_set', {
      p_session_id: sessionId,
      p_block_key: blockKey,
      p_set_index: setIndex,
      p_reps: set.reps,
      p_weight_kg: set.weight_kg,
      p_seconds: set.seconds,
      p_today: today,
    }),

  clearSet: (sessionId: string, blockKey: string, setIndex: number): Promise<void> =>
    rpc<void>('training_clear_set', { p_session_id: sessionId, p_block_key: blockKey, p_set_index: setIndex }),

  finishSession: (sessionId: string): Promise<void> =>
    rpc<void>('training_finish_session', { p_session_id: sessionId }),

  /** Put a workout on a day. The client, on their own days from 6 days ago to
   *  62 days ahead: one of their own workouts, or blank. Staff, from today to
   *  62 days ahead: also library workouts and drafts. It joins the program
   *  running that day, if any. */
  addWorkoutToDay: (
    userId: string, date: string, source: AddWorkoutSource, today: string, repeat: Repeat | null = null
  ): Promise<TrainingSession & { repeat_count: number }> =>
    rpc<TrainingSession & { repeat_count: number }>('training_add_workout_to_day', {
      p_user_id: userId, p_date: date, p_source: source, p_today: today, p_repeat: repeat,
    }),

  /** Add a habit to a client's days, outside any program. The coach may
   *  repeat it (up to 52 weeks); a client adds one day, within a week of today. */
  addHabit: (userId: string, source: AddHabitSource, date: string, repeat: Repeat | null, today: string): Promise<ClientHabit> =>
    rpc<ClientHabit>('training_add_habit', {
      p_user_id: userId, p_source: source, p_date: date, p_repeat: repeat, p_today: today,
    }),

  /** Stop a hand-added habit. The client removes one they added; for staff
   *  it is deleted when never ticked, else it ends and its ticks stay. */
  stopHabit: (clientHabitId: string, today: string): Promise<{ deleted: boolean; end_date?: string }> =>
    rpc<{ deleted: boolean; end_date?: string }>('training_stop_habit', { p_habit_id: clientHabitId, p_today: today }),

  /** The client ticks a hand-added habit (today and the 6 days before) */
  tickClientHabit: (clientHabitId: string, date: string, done: boolean, today: string): Promise<void> =>
    rpc<void>('training_tick_client_habit', { p_habit_id: clientHabitId, p_date: date, p_done: done, p_today: today }),

  /** What repeats for a client outside their programs, from today on */
  repeats: (userId: string, today: string): Promise<ClientRepeats> =>
    rpc<ClientRepeats>('training_repeats', { p_user_id: userId, p_today: today }),

  /** Staff: take a hand-added workout's days from today on off the calendar
   *  (days with logged sets stay). Returns how many went. */
  stopWorkoutRepeat: (clientWorkoutId: string, today: string): Promise<number> =>
    rpc<number>('training_stop_workout_repeat', { p_client_workout_id: clientWorkoutId, p_today: today }),

  /** A client's hand-added habits touching a range of days */
  listClientHabits: async (userId: string, from: string, to: string): Promise<ClientHabit[]> => {
    const { data, error } = await supabase
      .from('client_habits')
      .select('*')
      .eq('user_id', userId)
      .lte('start_date', to)
      .gte('end_date', from)
      .order('created_at');
    if (error) throw error;
    return (data ?? []) as ClientHabit[];
  },

  /** Every workout that is the client's own: their programs' and the ones
   *  outside programs, newest first */
  listClientWorkouts: async (userId: string): Promise<ClientWorkout[]> => {
    const { data, error } = await supabase
      .from('client_workouts')
      .select(CLIENT_WORKOUT_COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as ClientWorkout[];
  },

  // Library habits (staff)
  listHabits: async (): Promise<LibraryHabit[]> => {
    const { data, error } = await supabase.from('habits').select('*').is('archived_at', null).order('name');
    if (error) throw error;
    return (data ?? []) as LibraryHabit[];
  },

  createHabit: async (name: string): Promise<LibraryHabit> => {
    const { data, error } = await supabase.from('habits').insert({ name }).select().single();
    if (error) throw error;
    return data as LibraryHabit;
  },

  renameHabit: async (id: string, name: string): Promise<LibraryHabit> => {
    const { data, error } = await supabase.from('habits').update({ name }).eq('id', id).select().single();
    if (error) throw error;
    return data as LibraryHabit;
  },

  archiveHabit: async (id: string): Promise<void> => {
    const { error } = await supabase.from('habits').update({ archived_at: nowIso() }).eq('id', id);
    if (error) throw error;
  },

  /** The client adds a library exercise to one of their workouts: 3 empty
   *  sets at the end, marked added_by_client. Returns the workout. */
  addExercise: (sessionId: string, exerciseId: string, today: string): Promise<TrainingSession> =>
    rpc<TrainingSession>('training_add_exercise', { p_session_id: sessionId, p_exercise_id: exerciseId, p_today: today }),

  /** The client removes an exercise with no ticked sets: any in a workout they
   *  added, only their own additions in the coach's. Returns the workout. */
  removeExercise: (sessionId: string, blockKey: string): Promise<TrainingSession> =>
    rpc<TrainingSession>('training_remove_exercise', { p_session_id: sessionId, p_block_key: blockKey }),

  /** Rename a workout the client added */
  renameSession: (sessionId: string, name: string): Promise<void> =>
    rpc<void>('training_rename_session', { p_session_id: sessionId, p_name: name }),

  /** Save a workout's exercises and targets to "Saved by you" (up to 30) */
  saveMyWorkout: (sessionId: string, name: string): Promise<ClientWorkout> =>
    rpc<ClientWorkout>('training_save_my_workout', { p_session_id: sessionId, p_name: name }),

  /** Delete one of the client's saved workouts (never a program's) */
  deleteMyWorkout: (id: string): Promise<void> =>
    rpc<void>('training_delete_my_workout', { p_id: id }),

  /** Tick (done true) or untick a habit: the client, on their own program,
   *  today or the 6 days before, on a day it's due */
  tickHabit: (clientProgramId: string, habitKey: string, date: string, done: boolean, today: string): Promise<void> =>
    rpc<void>('training_tick_habit', {
      p_program_id: clientProgramId, p_habit_key: habitKey, p_date: date, p_done: done, p_today: today,
    }),

  /** The cardio habit: one number per day, the client's own */
  setCardio: async (date: string, minutes: number): Promise<void> => {
    const { data: auth } = await supabase.auth.getSession();
    const userId = auth.session?.user.id;
    if (!userId) throw new Error('Not signed in');
    const { error } = await supabase
      .from('cardio_logs')
      .upsert({ user_id: userId, log_date: date, minutes }, { onConflict: 'user_id,log_date' });
    if (error) throw error;
  },

  clearCardio: async (date: string): Promise<void> => {
    const { error } = await supabase.from('cardio_logs').delete().eq('log_date', date);
    if (error) throw error;
  },

  /** Name and how-to text for the exercises in a workout (anyone signed in can read these) */
  exerciseNotes: async (ids: string[]): Promise<Pick<Exercise, 'id' | 'name' | 'instructions' | 'equipment'>[]> => {
    if (ids.length === 0) return [];
    const { data, error } = await supabase.from('exercises').select('id, name, instructions, equipment').in('id', ids);
    if (error) throw error;
    return (data ?? []) as Pick<Exercise, 'id' | 'name' | 'instructions' | 'equipment'>[];
  },

  // ============================================
  // STAFF: LIBRARY
  // ============================================

  /** How many exercises, workouts and programs are in the library (not retired) */
  libraryCounts: async (): Promise<{ exercises: number; workouts: number; programs: number }> => {
    const count = async (table: 'exercises' | 'workouts' | 'programs') => {
      const { count: n, error } = await supabase
        .from(table)
        .select('id', { count: 'exact', head: true })
        .is('archived_at', null);
      if (error) throw error;
      return n ?? 0;
    };
    const [exercises, workouts, programs] = await Promise.all([count('exercises'), count('workouts'), count('programs')]);
    return { exercises, workouts, programs };
  },

  listExercises: async (): Promise<Exercise[]> => {
    const { data, error } = await supabase
      .from('exercises')
      .select('*')
      .is('archived_at', null)
      .order('name');
    if (error) throw error;
    return (data ?? []) as Exercise[];
  },

  createExercise: async (input: ExerciseInput): Promise<Exercise> => {
    const { data, error } = await supabase.from('exercises').insert(input).select().single();
    if (error) throw error;
    return data as Exercise;
  },

  /** Kind never changes once created (logged history depends on it) */
  updateExercise: async (id: string, patch: Omit<ExerciseInput, 'kind'>): Promise<Exercise> => {
    const { data, error } = await supabase.from('exercises').update(patch).eq('id', id).select().single();
    if (error) throw error;
    return data as Exercise;
  },

  /** Leaves the pickers; workouts and history that use it keep it */
  archiveExercise: async (id: string): Promise<void> => {
    const { error } = await supabase.from('exercises').update({ archived_at: nowIso() }).eq('id', id);
    if (error) throw error;
  },

  listWorkouts: async (): Promise<Workout[]> => {
    const { data, error } = await supabase
      .from('workouts')
      .select('*')
      .is('archived_at', null)
      .order('name');
    if (error) throw error;
    return (data ?? []) as Workout[];
  },

  createWorkout: async (input: WorkoutInput): Promise<Workout> => {
    const { data, error } = await supabase.from('workouts').insert(input).select().single();
    if (error) throw error;
    return data as Workout;
  },

  /** Affects future assignments only: clients keep the copy they were given */
  updateWorkout: async (id: string, input: WorkoutInput): Promise<Workout> => {
    const { data, error } = await supabase.from('workouts').update(input).eq('id', id).select().single();
    if (error) throw error;
    return data as Workout;
  },

  archiveWorkout: async (id: string): Promise<void> => {
    const { error } = await supabase.from('workouts').update({ archived_at: nowIso() }).eq('id', id);
    if (error) throw error;
  },

  listPrograms: async (): Promise<Program[]> => {
    const { data, error } = await supabase
      .from('programs')
      .select('*')
      .is('archived_at', null)
      .order('name');
    if (error) throw error;
    return (data ?? []) as Program[];
  },

  createProgram: async (input: ProgramInput): Promise<Program> => {
    const { data, error } = await supabase.from('programs').insert(input).select().single();
    if (error) throw error;
    return data as Program;
  },

  updateProgram: async (id: string, input: ProgramInput): Promise<Program> => {
    const { data, error } = await supabase.from('programs').update(input).eq('id', id).select().single();
    if (error) throw error;
    return data as Program;
  },

  archiveProgram: async (id: string): Promise<void> => {
    const { error } = await supabase.from('programs').update({ archived_at: nowIso() }).eq('id', id);
    if (error) throw error;
  },

  // ============================================
  // STAFF: A CLIENT'S PROGRAM AND CALENDAR
  // ============================================

  /** What assigning would do, without changing anything. The client gets their
   *  own copy of the program, its workouts and its habits. */
  assignPreview: (userId: string, programId: string, start: string, today: string): Promise<AssignPreview> =>
    rpc<AssignPreview>('training_assign_program', {
      p_user_id: userId, p_program_id: programId, p_start: start, p_today: today, p_dry_run: true,
    }),

  assign: (userId: string, programId: string, start: string, today: string): Promise<AssignResult> =>
    rpc<AssignResult>('training_assign_program', {
      p_user_id: userId, p_program_id: programId, p_start: start, p_today: today, p_dry_run: false,
    }),

  endProgramPreview: (clientProgramId: string, today: string): Promise<{ removes: number }> =>
    rpc<{ removes: number }>('training_end_program', { p_client_program_id: clientProgramId, p_today: today, p_dry_run: true }),

  endProgram: (clientProgramId: string, today: string): Promise<{ removed: number; deleted: boolean }> =>
    rpc<{ removed: number; deleted: boolean }>('training_end_program', { p_client_program_id: clientProgramId, p_today: today, p_dry_run: false }),

  /** Change one planned workout ('one'), or the program's workout it came from
   *  and every upcoming day that still matches it ('upcoming'). Exercises the
   *  client added stay. Returns how many days changed. */
  updateSession: (
    sessionId: string,
    input: WorkoutInput,
    scope: 'one' | 'upcoming',
    today: string
  ): Promise<number> =>
    rpc<number>('training_update_session', {
      p_session_id: sessionId,
      p_name: input.name,
      p_instructions: input.instructions,
      p_blocks: input.blocks,
      p_scope: scope,
      p_today: today,
    }),

  /** Older form of addWorkoutToDay with a library workout (today to 62 days ahead) */
  addSession: (userId: string, date: string, workoutId: string, today: string): Promise<string> =>
    rpc<string>('training_add_session', { p_user_id: userId, p_date: date, p_workout_id: workoutId, p_today: today }),

  /** Staff for any workout, the client for one they added; a workout with
   *  logged sets stays */
  deleteSession: (sessionId: string): Promise<void> =>
    rpc<void>('training_delete_session', { p_session_id: sessionId }),

  // ============================================
  // STAFF: A CLIENT'S OWN PROGRAM (build, copy, change, save to the library)
  // ============================================

  /** What creating this program for the client would do; nothing is saved */
  createClientProgramPreview: (userId: string, input: ClientProgramInput, today: string): Promise<NewClientProgramPreview> =>
    saveClientProgram<NewClientProgramPreview>(null, userId, input, null, today, true),

  /** A program built on the client, or copied from another client or a past
   *  program (workouts as drafts with new ids). Starts today to a year ahead;
   *  whatever overlaps ends the day before. */
  createClientProgram: (userId: string, input: ClientProgramInput, today: string): Promise<NewClientProgramResult> =>
    saveClientProgram<NewClientProgramResult>(null, userId, input, null, today, false),

  /** What saving these changes would do; nothing is saved */
  updateClientProgramPreview: (
    programId: string,
    input: ClientProgramInput,
    expectedUpdatedAt: string,
    today: string
  ): Promise<ClientProgramChangePreview> =>
    saveClientProgram<ClientProgramChangePreview>(programId, null, input, expectedUpdatedAt, today, true),

  /** Save changes to a client's program. expectedUpdatedAt is the program's
   *  updated_at as loaded, untouched; the save is refused if someone saved in
   *  between or the program has ended. Reload the program before saving it
   *  again. */
  updateClientProgram: (
    programId: string,
    input: ClientProgramInput,
    expectedUpdatedAt: string,
    today: string
  ): Promise<ClientProgramChangeResult> =>
    saveClientProgram<ClientProgramChangeResult>(programId, null, input, expectedUpdatedAt, today, false),

  /** A client's program as a new library program: its scheduled workouts are
   *  copied into the library, running habits come without dates, notes stay
   *  with the client */
  saveProgramAsTemplate: (clientProgramId: string, name: string): Promise<ProgramAsTemplateResult> =>
    rpc<ProgramAsTemplateResult>('training_save_program_as_template', { p_program_id: clientProgramId, p_name: name }),
};
