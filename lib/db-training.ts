/**
 * Training data layer, exposed as `db.training` (lib/database.ts).
 * ABSTRACTION: screens never call Supabase directly.
 *
 * Clients only ever change their calendar and logs through the training_*
 * server functions, which check the caller and keep the rules (see
 * supabase/migrations/20261209_training.sql). The library tables (exercises,
 * workouts, programs) are written directly by staff under row-level rules.
 * Cardio is the one thing a client writes to a table: their own day's minutes.
 *
 * Every call throws on failure; callers show the error (no hidden retries).
 */

import { supabase } from './supabase';
import type {
  AssignPreview,
  AssignResult,
  BodyPart,
  Equipment,
  Exercise,
  ExerciseKind,
  LoggedSet,
  Program,
  ProgramContent,
  TrainingProgress,
  TrainingRange,
  TrainingSession,
  WeekTrainingMarker,
  Workout,
  WorkoutBlock,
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

const nowIso = () => new Date().toISOString();

export const trainingDb = {
  // ============================================
  // READS (a client for themself, staff for their clients)
  // ============================================

  /** Whether the signed-in user has ever had a program or a workout (shows the Train tab) */
  hasTraining: (): Promise<boolean> => rpc<boolean>('training_has_training'),

  /** Programs, workouts (with logged sets and last-time numbers) and cardio, up to 62 days */
  getRange: (userId: string, from: string, to: string): Promise<TrainingRange> =>
    rpc<TrainingRange>('training_get_range', { p_user_id: userId, p_from: from, p_to: to }),

  getSession: (sessionId: string): Promise<TrainingSession | null> =>
    rpc<TrainingSession | null>('training_get_session', { p_session_id: sessionId }),

  progress: (userId: string, today: string): Promise<TrainingProgress> =>
    rpc<TrainingProgress>('training_progress', { p_user_id: userId, p_today: today }),

  /** Staff: one row per client-day with training or cardio in the week */
  weekMarkers: async (weekStart: string): Promise<WeekTrainingMarker[]> =>
    (await rpc<WeekTrainingMarker[] | null>('training_week_markers', { p_week_start: weekStart })) ?? [],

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

  /** What assigning would do, without changing anything */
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

  /** Change one planned workout, or every upcoming copy of it in the program. Returns how many changed. */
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

  addSession: (userId: string, date: string, workoutId: string, today: string): Promise<string> =>
    rpc<string>('training_add_session', { p_user_id: userId, p_date: date, p_workout_id: workoutId, p_today: today }),

  /** Staff only; a workout with logged sets stays */
  deleteSession: (sessionId: string): Promise<void> =>
    rpc<void>('training_delete_session', { p_session_id: sessionId }),
};
