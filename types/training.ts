/**
 * Training types: the exercise library, saved workouts and programs, and a
 * client's assigned program, calendar and logged sets. Shapes match the JSON
 * the training_* server functions return (supabase/migrations/20261209_training.sql).
 */

export type ExerciseKind = 'weight_reps' | 'reps' | 'time';

export type BodyPart = 'Chest' | 'Back' | 'Shoulders' | 'Arms' | 'Legs' | 'Glutes' | 'Core' | 'Full body';

export type Equipment = 'Barbell' | 'Dumbbell' | 'Cable' | 'Machine' | 'Bodyweight' | 'Kettlebell' | 'Band' | 'Other';

export interface Exercise {
  id: string;
  name: string;
  kind: ExerciseKind;
  body_part: BodyPart;
  equipment: Equipment | null;
  instructions: string | null;
  is_builtin: boolean;
  created_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Seconds for the lift (up), the pause at the top, the lowering (down) and the
 *  pause at the bottom. up may be "X": explosive. */
export interface Tempo {
  up: number | 'X';
  top: number;
  down: number;
  bottom: number;
}

/** One set's target. Reps can be a single number (min only, or min = max) or a
 *  range; weight may be blank so the client picks. Time sets use seconds. */
export interface SetTarget {
  reps_min?: number | null;
  reps_max?: number | null;
  weight_kg?: number | null;
  seconds?: number | null;
}

/** One exercise inside a workout. `key` is stable: logged sets point at it. */
export interface WorkoutBlock {
  key: string;
  exercise_id: string;
  name: string;
  kind: ExerciseKind;
  notes?: string | null;
  tempo?: Tempo | null;
  sets: SetTarget[];
}

export interface Workout {
  id: string;
  name: string;
  instructions: string | null;
  blocks: WorkoutBlock[];
  created_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProgramPhase {
  name?: string | null;
  weeks: number;
  /** Monday first; a workout id or null (rest) for each weekday */
  days: (string | null)[];
}

export interface ProgramCardio {
  minutes: number;
  /** ISO weekdays, 1 = Monday ... 7 = Sunday */
  days: number[];
}

export interface ProgramContent {
  phases: ProgramPhase[];
  cardio?: ProgramCardio | null;
  /** Only on assigned copies: workout id to name, as it was when assigned */
  names?: Record<string, string>;
}

export interface Program {
  id: string;
  name: string;
  notes: string | null;
  content: ProgramContent;
  created_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A program as given to one client (a copy, with its own dates) */
export interface ClientProgram {
  id: string;
  program_id: string | null;
  name: string;
  notes: string | null;
  content: ProgramContent;
  start_date: string;
  /** Last day. Ending early pulls it in; before start_date = cancelled */
  end_date: string;
}

export interface LoggedSet {
  block_key: string;
  set_index: number;
  exercise_id: string;
  reps: number | null;
  weight_kg: number | null;
  seconds: number | null;
}

export interface HistorySet {
  set_index: number;
  reps: number | null;
  weight_kg: number | null;
  seconds: number | null;
}

export interface ExerciseHistory {
  /** The most recent earlier workout with this exercise (any program) */
  last: { date: string; session_id: string; sets: HistorySet[] } | null;
  /** The best single set before this workout */
  best: { date: string; reps: number | null; weight_kg: number | null; seconds: number | null } | null;
}

export type SessionStatus = 'planned' | 'done' | 'removed';

export interface TrainingSession {
  id: string;
  user_id: string;
  client_program_id: string | null;
  workout_id: string | null;
  name: string;
  instructions: string | null;
  blocks: WorkoutBlock[];
  /** Where the program put it */
  planned_date: string;
  /** Where it is now (clients can move it) */
  session_date: string;
  week_number: number | null;
  phase_index: number | null;
  status: SessionStatus;
  removed_by_client: boolean;
  started_at: string | null;
  completed_at: string | null;
  sets: LoggedSet[];
  /** Keyed by exercise id */
  history: Record<string, ExerciseHistory>;
}

export interface CardioLog {
  log_date: string;
  minutes: number;
}

export interface TrainingRange {
  programs: ClientProgram[];
  sessions: TrainingSession[];
  cardio: CardioLog[];
}

export interface ProgressSession {
  session_id: string;
  date: string;
  workout: string;
  sets: HistorySet[];
}

export interface ProgressExercise {
  exercise_id: string;
  name: string;
  kind: ExerciseKind;
  body_part: BodyPart;
  last_date: string | null;
  /** Oldest first */
  sessions: ProgressSession[];
}

export interface TrainingProgress {
  current_program: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
    state: 'current' | 'upcoming' | 'ended';
  } | null;
  program_exercise_ids: string[];
  exercises: ProgressExercise[];
}

/** One client-day on the coach's weekly grid */
export interface WeekTrainingMarker {
  client_id: string;
  day: string;
  sessions: number;
  done: number;
  logged: number;
  removed: number;
  cardio_minutes: number;
}

export interface AssignPreview {
  sessions: number;
  first_date: string | null;
  last_date: string | null;
  end_date: string;
  weeks: number;
  replaces: { id: string; name: string; start_date: string; end_date: string }[];
  removes: number;
}

export interface AssignResult {
  client_program_id: string;
  sessions: number;
  first_date: string | null;
  last_date: string | null;
  end_date: string;
  weeks: number;
  removed: number;
}
