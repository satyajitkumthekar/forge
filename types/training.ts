/**
 * Training types: the exercise library, saved workouts and programs, and each
 * client's own programs, workouts, calendar, logged sets and habit ticks.
 * Shapes match the JSON the training_* server functions return
 * (supabase/migrations/20261209_training.sql, 20261211_client_programs.sql).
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
  /** The form video on Bunny Stream, when there is one */
  video_id?: string | null;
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
  /** The client added this set on the day. It isn't part of the coach's plan,
   *  so the target line doesn't go by it. */
  added?: boolean;
}

/** What a workout's first, second and third superset are called */
export type SupersetName = 'primary' | 'secondary' | 'tertiary';

/** A target the coach saved in words (typed, or drafted by the AI and kept)
 *  for the client's next time doing the exercise */
export interface TargetNote {
  text: string;
  /** The day it was saved, shown to the client with it */
  on: string;
  /** The client's last workout with the exercise at that moment, null if none.
   *  A later one means the note has had its turn. */
  after: string | null;
  /** The client it was written for: a copied workout can't show it to another */
  for: string;
}

/** One exercise inside a workout. `key` is stable: logged sets point at it. */
export interface WorkoutBlock {
  key: string;
  exercise_id: string;
  name: string;
  kind: ExerciseKind;
  /** Coach notes are gone: never shown, and saved as null. A line saved while
   *  there were notes may still hold one until it is next saved. */
  notes?: string | null;
  /** This line's own How to do it: the parts (technique, tempo, attention)
   *  the coach changed for this workout, as labelled lines. Absent = the
   *  exercise's usual text from the library. */
  how_to?: string | null;
  /** Only on a line that is just words (a walk, see isTextOnly): what to do,
   *  as the coach typed it, e.g. "20 min at 15 incline, 3 kmph". Such a line
   *  has no sets or reps to fill in: the client reads it and ticks it done. */
  text?: string | null;
  tempo?: Tempo | null;
  sets: SetTarget[];
  /** Only on a day's workout: the client added this exercise themself. The
   *  coach's changes to the workout keep it. Library and program workouts
   *  never carry it. */
  added_by_client?: boolean;
  /** Exercises next to each other that share this id are one superset: a set
   *  of each in turn, with a rest after every set. One on its own counts as
   *  none. A workout's first three supersets are called Primary, Secondary
   *  and Tertiary, by their order (supersetNames); nothing is saved for that. */
  superset?: string | null;
  /** Seconds to rest after each set of this exercise. A line in a named
   *  superset rests for as long as the name says instead (restSecondsFor). */
  rest_seconds?: number | null;
  /** The sets that are drop sets, as set numbers from 1: at failure, drop to
   *  about half the weight and carry on to failure again with no rest. The
   *  drop's reps aren't counted, so the set is logged as usual. */
  drop_sets?: number[];
  /** The first way a drop set was saved: the last set is one. Read through
   *  dropSetNumbers, which understands both. */
  drop_set?: boolean;
  /** Warm-up sets before the first set (weighted exercises only): 1 at 60% of
   *  its weight, or 2 at 30% and then 60%. They aren't in `sets` and nothing
   *  is logged for them, so no count, best or target sees one. */
  warm_ups?: number;
  /** The coach turned the target on for this exercise (weighted ones only):
   *  the client's workout says above the sets what to do with the weight
   *  today: stay at it, or go heavier. The words are worked out each time
   *  from what the client has lifted (targetNote); this on/off is all that
   *  is saved. */
  auto_target?: boolean;
  /** Words for the next time, in place of the worked-out target line. Only
   *  counts while auto_target is on (see liveTargetNote). */
  target_note?: TargetNote | null;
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
  /** Monday first; a workout id or null (rest) for each weekday. A library
   *  program points at library workouts, a client's program at its own
   *  workouts (ClientWorkout ids). */
  days: (string | null)[];
}

export interface ProgramCardio {
  minutes: number;
  /** ISO weekdays, 1 = Monday ... 7 = Sunday */
  days: number[];
}

/** A habit: a tick box with a name and the days it's due */
export interface ProgramHabit {
  /** A uuid the app picks for a new habit (newUuid()); ticks point at it */
  key: string;
  /** Up to 60 characters */
  name: string;
  /** ISO weekdays it's due, 1 = Monday ... 7 = Sunday */
  days: number[];
  /** Client programs only, set by the server: the first day it's due */
  from?: string;
  /** Client programs only, set by the server: the first day it's no longer
   *  due (it was removed, or its days changed and a copy with the new days
   *  took over). Editors hide habits that have one. */
  until?: string | null;
}

export interface ProgramContent {
  phases: ProgramPhase[];
  cardio?: ProgramCardio | null;
  /** Up to 10 running habits. Editors send { key, name, days } only. */
  habits?: ProgramHabit[];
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

/** A client's own program: a copy with its own dates, workouts and habits */
export interface ClientProgram {
  id: string;
  /** The library program it came from, if any */
  program_id: string | null;
  name: string;
  notes: string | null;
  content: ProgramContent;
  start_date: string;
  /** Last day. Ending early pulls it in; before start_date = cancelled */
  end_date: string;
  /** When it last changed. The server always sends it; send it back exactly
   *  as received when saving (never through Date, which drops microseconds
   *  and gets the save refused). Optional only for data cached before
   *  20261211. */
  updated_at?: string;
}

/** One of a client's own workouts: a workout of one of their programs
 *  (client_program_id set), or one they saved themself (null) */
export interface ClientWorkout {
  id: string;
  user_id: string;
  client_program_id: string | null;
  name: string;
  instructions: string | null;
  /** The coach's version: never marked added_by_client */
  blocks: WorkoutBlock[];
  /** The library workout it was copied from, if that still exists */
  source_workout_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A program workout as the program editor sends it. A new one gets a fresh
 *  uuid from the app (newUuid()), so the program's days can point at it
 *  before it is saved. */
export interface WorkoutDraft {
  id: string;
  name: string;
  instructions: string | null;
  blocks: WorkoutBlock[];
  source_workout_id: string | null;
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

/** How a workout got onto its day: the program's schedule, a coach, or the client */
export type SessionOrigin = 'schedule' | 'coach' | 'client';

export interface TrainingSession {
  id: string;
  user_id: string;
  client_program_id: string | null;
  /** The client workout it was made from (a program's or a saved one), if any */
  client_workout_id: string | null;
  /** The library workout it started from, if any */
  workout_id: string | null;
  origin: SessionOrigin;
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
  /** Swapped or deleted from the program's workout and not yet kept or let go */
  changes?: WorkoutChange[] | null;
}

/** A change to one exercise's sets on a day (training_change_sets) */
export type SetChange = 'add' | 'delete' | 'drop_on' | 'drop_off' | 'warm_up_add' | 'warm_up_delete';

/** One exercise swapped or deleted: `name` is the one that left, `to` the key
 *  of the one in its place (null when it was deleted) */
export interface WorkoutChange {
  from: string;
  name: string;
  to: string | null;
}

export interface CardioLog {
  log_date: string;
  minutes: number;
}

/** One habit done on one day: a program's habit (program + key) or a
 *  hand-added one (client_habit_id) */
export interface HabitTick {
  client_program_id: string | null;
  habit_key: string | null;
  client_habit_id?: string | null;
  log_date: string;
}

/** A habit covering a range (ended ones included): one of a program's, or
 *  one added by hand (client_habit_id set, no program or key) */
export interface HabitItem {
  client_program_id: string | null;
  key: string | null;
  client_habit_id?: string | null;
  /** Hand-added habits only: who added it */
  origin?: 'coach' | 'client';
  name: string;
  /** ISO weekdays, 1 = Monday ... 7 = Sunday */
  days: number[];
  /** First day due */
  from: string;
  /** First day no longer due, or null while it runs */
  until: string | null;
}

export interface TrainingRange {
  programs: ClientProgram[];
  sessions: TrainingSession[];
  cardio: CardioLog[];
  /** The habits covering the range (the programs' and the hand-added ones),
   *  and the range's ticks. The server always sends it; optional only
   *  because a range cached before 20261211 lacks it. */
  habits?: { items: HabitItem[]; ticks: HabitTick[] };
}

/** A light row for month views: no blocks, sets or history */
export interface SessionSummary {
  id: string;
  client_program_id: string | null;
  client_workout_id: string | null;
  workout_id: string | null;
  origin: SessionOrigin;
  name: string;
  planned_date: string;
  session_date: string;
  week_number: number | null;
  phase_index: number | null;
  status: SessionStatus;
  removed_by_client: boolean;
  /** Sets logged */
  set_count: number;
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

/** One habit (by name) over the last 28 days */
export interface HabitStat {
  name: string;
  /** Days ticked */
  done: number;
  /** Days it was due (today counts once ticked) */
  due: number;
}

/** The numbers at the top of Progress */
export interface TrainingStats {
  /** Workouts done: finished, or a past day with at least one set ticked */
  done_total: number;
  /** The first day a workout was done */
  first_date: string | null;
  /** Done this calendar month */
  this_month: number;
  /** Last 28 days by planned day, program and coach workouts only. A workout
   *  the client removed counts as missed; one a coach removed doesn't count;
   *  today counts once done. */
  on_plan: { done: number; planned: number };
  /** Weeks in a row (Monday to Sunday) with a workout done; this week counts
   *  once it has one */
  streak_weeks: number;
  /** Last 28 days, one row per habit name, A to Z */
  habits: HabitStat[];
}

export interface TrainingProgress {
  current_program: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
    state: 'current' | 'upcoming' | 'ended';
  } | null;
  /** The current program's exercises, plus any logged in its planned workouts */
  program_exercise_ids: string[];
  exercises: ProgressExercise[];
  stats: TrainingStats;
}

/** One client-day on the coach's weekly grid */
export interface WeekTrainingMarker {
  client_id: string;
  day: string;
  /** Planned by the program or a coach (what the client adds is extra) */
  sessions: number;
  done: number;
  logged: number;
  removed: number;
  cardio_minutes: number;
}

/** A program a new one cuts short: it ends the day before the new start (one
 *  that hadn't begun by then is cancelled, or removed if it has nothing) */
export interface ReplacedProgram {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
}

export interface AssignPreview {
  sessions: number;
  first_date: string | null;
  last_date: string | null;
  end_date: string;
  weeks: number;
  replaces: ReplacedProgram[];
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

/** What creating a client program would do (nothing is saved) */
export interface NewClientProgramPreview {
  sessions: number;
  first_date: string | null;
  last_date: string | null;
  end_date: string;
  weeks: number;
  replaces: ReplacedProgram[];
  /** Not-started program and coach workouts from the start date on that come off */
  removes: number;
  /** Workouts the client added from the start date on: they stay on their
   *  days, no longer part of a program */
  unlinks: number;
}

export interface NewClientProgramResult {
  client_program_id: string;
  sessions: number;
  first_date: string | null;
  last_date: string | null;
  end_date: string;
  weeks: number;
  removed: number;
  updated_at: string;
}

/** What saving changes to a client program would do (nothing is saved).
 *  Counts of workouts on the calendar. */
export interface ClientProgramChangePreview {
  /** Upcoming program workouts left exactly as they were */
  kept: number;
  /** Workouts that changed: a new version, or another workout on that day */
  refreshed: number;
  added: number;
  removed: number;
  /** The client's own workouts that left the program (outside its new dates) */
  unlinked: number;
  end_date: string;
}

export interface ClientProgramChangeResult extends ClientProgramChangePreview {
  client_program_id: string;
  updated_at: string;
}

/** A client's program saved as a new library program */
export interface ProgramAsTemplateResult {
  program_id: string;
  /** Library workouts the new program uses (one per scheduled workout) */
  workouts: number;
  /** How many of those were added to the library; the rest were already there */
  new_workouts: number;
}

/** Staff acting as the coach on their own account send as: 'coach' */
type AsCoach = { as?: 'coach' };

/** What to put on a day (training_add_workout_to_day) */
export type AddWorkoutSource = AsCoach &
  (
    | /** One of the client's own workouts */ { client_workout_id: string }
    | /** A library workout (staff only) */ { workout_id: string }
    | /** Built on the spot (staff only) */ { draft: { name: string; instructions: string | null; blocks: WorkoutBlock[] } }
    | /** An empty workout named "Workout" */ { blank: true }
  );

/** Every week on these weekdays (1 = Monday ... 7 = Sunday) for this many
 *  weeks from the start day. Coach only. */
export interface Repeat {
  days: number[];
  weeks: number;
}

/** A library habit: just its name */
export interface LibraryHabit {
  id: string;
  name: string;
  created_by: string | null;
  archived_at: string | null;
  created_at: string;
}

/** A habit added to a client by hand: one day (start = end) or a repeat */
export interface ClientHabit {
  id: string;
  user_id: string;
  name: string;
  days: number[];
  start_date: string;
  /** Last day due */
  end_date: string;
  origin: 'coach' | 'client';
  source_habit_id: string | null;
  created_by: string | null;
  created_at: string;
}

/** What habit to add (training_add_habit) */
export type AddHabitSource = AsCoach & ({ name: string } | { habit_id: string });

/** A workout the coach added by hand that still has two or more days to come */
export interface RepeatingWorkout {
  client_workout_id: string;
  name: string;
  exercises: number;
  days: number[];
  /** Last day on the calendar */
  until: string;
  /** Days still to come */
  count: number;
  next_session_id: string;
}

/** What repeats for a client outside their programs (training_repeats) */
export interface ClientRepeats {
  workouts: RepeatingWorkout[];
  habits: ClientHabit[];
}
