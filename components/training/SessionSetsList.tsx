/**
 * SessionSetsList - what a client lifted in one workout, exercise by
 * exercise: "Back squat" then "100×5 · 100×5 · 95×6 ↑". One ↑ per exercise,
 * when its top set beat the top set last time.
 *   compact  the admin row's narrow day column: the exercises with sets
 *            (each name opens its progress when onOpenExercise is given),
 *            then the ones not logged yet in one line. With the client's
 *            progress passed in, each exercise shows its last three
 *            workouts, this one on top, each line led by its date.
 *   (full)   a workout on the coach's training page: every exercise with
 *            its sets, or "Not logged", and the coach's target under it.
 * A set that was a new personal best when it was lifted is in orange.
 */

import React from 'react';
import type { LoggedSet, TrainingProgress, TrainingSession, WorkoutBlock } from '@/types/training';
import { useWeightUnit } from '@/lib/weight-unit';
import { blockSummary, dayMonth, formatSet, isTextOnly, newBests } from '@/utils/training';
import { dropSetNumbers, supersetLabel, supersetNames, supersetPlaces } from '@/utils/training-workout';
import { setCompact, topBeatLastTime, workoutsBefore, workoutTops } from '@/utils/training-progress';

interface SessionSetsListProps {
  session: TrainingSession;
  compact?: boolean;
  /** Makes each exercise name a link to its progress */
  onOpenExercise?: (exerciseId: string, name: string) => void;
  /** Compact: who to credit for an exercise the client added to the coach's
   *  workout ("added by Priya"); "the client" when left out */
  clientName?: string | null;
  /** Compact: the client's progress, so each exercise also shows the two
   *  workouts before this one. Left out, only this workout's sets show. */
  progress?: TrainingProgress | null;
}

function ExerciseName({
  block,
  compact,
  onOpenExercise,
}: {
  block: WorkoutBlock;
  compact: boolean;
  onOpenExercise?: (exerciseId: string, name: string) => void;
}) {
  const size = compact ? 'text-xs' : 'text-sm';
  if (!onOpenExercise) return <span className={`${size} font-medium text-ink break-words`}>{block.name}</span>;
  return (
    <button
      type="button"
      onClick={() => onOpenExercise(block.exercise_id, block.name)}
      aria-label={`${block.name}: see progress`}
      className={`${size} font-medium text-ink text-left break-words underline decoration-dotted decoration-ink-faint underline-offset-[3px] hover:decoration-solid hover:decoration-ink focus-visible:outline-none focus-visible:decoration-solid focus-visible:decoration-ink transition-colors duration-150`}
    >
      {block.name}
    </button>
  );
}

/** One exercise's sets in a line, "100×5 · 100×5", a new best in orange */
function Sets<T>({ sets, show, best }: { sets: T[]; show: (set: T) => string; best: (set: T) => boolean }) {
  return (
    <>
      {sets.map((set, i) => (
        <React.Fragment key={i}>
          {i > 0 && ' · '}
          {best(set) ? (
            <span className="font-semibold text-clay-text">
              {show(set)}
              <span className="sr-only"> new PB</span>
            </span>
          ) : (
            show(set)
          )}
        </React.Fragment>
      ))}
    </>
  );
}

export default function SessionSetsList({ session, compact = false, onOpenExercise, clientName, progress }: SessionSetsListProps) {
  const unit = useWeightUnit();
  const blocks = session.blocks.map((block) => {
    const sets: LoggedSet[] = session.sets
      .filter((s) => s.block_key === block.key)
      .sort((a, b) => a.set_index - b.set_index);
    // A walk is ticked, not measured: no numbers to show and none to beat
    const textOnly = isTextOnly(block);
    const up = !textOnly && topBeatLastTime(block.kind, sets, session.history[block.exercise_id]?.last?.sets);
    return { block, sets, up, textOnly };
  });

  const arrow = (
    <span className="text-ink" title="Top set beat last time">
      {/* No break before the arrow: it stays with the last set */}
      {'\u00A0'}↑<span className="sr-only"> top set beat last time</span>
    </span>
  );

  // This workout's new bests, by the set's place in it
  const bests = new Set(newBests(session).map((b) => `${b.set.block_key}:${b.set.set_index}`));
  const isBest = (set: LoggedSet) => bests.has(`${set.block_key}:${set.set_index}`);

  const places = supersetPlaces(session.blocks);
  // A workout's first three supersets go by their names: Primary, Secondary, Tertiary
  const names = supersetNames(session.blocks);

  if (compact) {
    const logged = blocks.filter((b) => b.sets.length > 0);
    const waiting = blocks.filter((b) => b.sets.length === 0);
    // The two workouts before this one, exercise by exercise (latest first)
    const earlierOf = (block: WorkoutBlock) => {
      const exercise = progress?.exercises.find((e) => e.exercise_id === block.exercise_id);
      return exercise ? workoutsBefore(exercise.sessions, session.id, session.session_date) : [];
    };
    return (
      <div className={progress ? 'space-y-2' : 'space-y-[5px]'}>
        {logged.map(({ block, sets, up, textOnly }) => {
          const earlier = textOnly ? [] : earlierOf(block);
          const line = textOnly ? 'Done' : <Sets sets={sets} show={(set) => setCompact(block.kind, set, unit)} best={isBest} />;
          // Which of the earlier workouts set a new best, and with which set
          const exercise = earlier.length > 0 ? progress?.exercises.find((e) => e.exercise_id === block.exercise_id) : undefined;
          const tops = new Map((exercise ? workoutTops(exercise) : []).filter((w) => w.newBest).map((w) => [w.session.session_id, w.top]));
          return (
            <div key={block.key}>
              <div className="leading-[1.35]">
                <ExerciseName block={block} compact onOpenExercise={textOnly ? undefined : onOpenExercise} />
                {block.added_by_client && session.origin !== 'client' && (
                  <span className="text-[11px] text-ink-muted"> · added by {clientName || 'the client'}</span>
                )}
              </div>
              {earlier.length === 0 ? (
                <div className="text-[11px] leading-[1.4] text-ink-soft tabular-nums break-words">
                  {line}
                  {up && arrow}
                </div>
              ) : (
                // Its last three workouts, this one on top
                <dl className="mt-px grid grid-cols-[auto_1fr] gap-x-2 text-[11px] leading-[1.45] tabular-nums">
                  <dt className="text-ink-muted whitespace-nowrap">{dayMonth(session.session_date)}</dt>
                  <dd className="min-w-0 text-ink break-words">
                    {line}
                    {up && arrow}
                  </dd>
                  {earlier.map((before) => (
                    <React.Fragment key={before.session_id}>
                      <dt className="text-ink-muted whitespace-nowrap">{dayMonth(before.date)}</dt>
                      <dd className="min-w-0 text-ink-muted break-words">
                        <Sets
                          sets={[...before.sets].sort((a, b) => a.set_index - b.set_index)}
                          show={(set) => setCompact(block.kind, set, unit)}
                          best={(set) => tops.get(before.session_id) === set}
                        />
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
            </div>
          );
        })}
        {waiting.length > 0 && (
          <div className="text-[11px] leading-[1.4] text-ink-muted break-words">
            {waiting.map((b) => b.block.name).join(', ')}: not logged{session.status === 'done' ? '' : ' yet'}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {blocks.map(({ block, sets, up, textOnly }) => (
        <div key={block.key}>
          <div>
            <ExerciseName block={block} compact={false} onOpenExercise={textOnly ? undefined : onOpenExercise} />
          </div>
          {sets.length > 0 ? (
            <div className="text-sm text-ink-soft tabular-nums break-words">
              {textOnly ? 'Done' : <Sets sets={sets} show={(set) => formatSet(block.kind, set, unit)} best={isBest} />}
              {up && arrow}
            </div>
          ) : (
            <div className="text-xs text-ink-muted">Not logged</div>
          )}
          {(!textOnly || blockSummary(block)) && (
            <div className="text-xs text-ink-muted tabular-nums break-words">
              {textOnly ? blockSummary(block) : `Target ${blockSummary(block, unit)}`}
              {dropSetNumbers(block).length ? ' · drop set' : ''}
              {places.has(block.key) ? ` · ${names.get(block.key) ? supersetLabel(names.get(block.key)) : 'superset'}` : ''}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
