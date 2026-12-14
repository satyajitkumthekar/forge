/**
 * SessionSetsList - what a client lifted in one workout, exercise by
 * exercise: "Back squat" then "100×5 · 100×5 · 95×6 ↑". One ↑ per exercise,
 * when its top set beat the top set last time.
 *   compact  the admin row's narrow day column: the exercises with sets
 *            (each name opens its progress when onOpenExercise is given),
 *            then the ones not logged yet in one line.
 *   (full)   a workout on the coach's training page: every exercise with
 *            its sets, or "Not logged", and the coach's target under it.
 */

import React from 'react';
import type { LoggedSet, TrainingSession, WorkoutBlock } from '@/types/training';
import { useWeightUnit } from '@/lib/weight-unit';
import { blockSummary, formatSet, isTextOnly } from '@/utils/training';
import { dropSetNumbers, supersetPlaces } from '@/utils/training-workout';
import { setCompact, topBeatLastTime } from '@/utils/training-progress';

interface SessionSetsListProps {
  session: TrainingSession;
  compact?: boolean;
  /** Makes each exercise name a link to its progress */
  onOpenExercise?: (exerciseId: string, name: string) => void;
  /** Compact: who to credit for an exercise the client added to the coach's
   *  workout ("added by Priya"); "the client" when left out */
  clientName?: string | null;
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

export default function SessionSetsList({ session, compact = false, onOpenExercise, clientName }: SessionSetsListProps) {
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

  const places = supersetPlaces(session.blocks);

  if (compact) {
    const logged = blocks.filter((b) => b.sets.length > 0);
    const waiting = blocks.filter((b) => b.sets.length === 0);
    return (
      <div className="space-y-[5px]">
        {logged.map(({ block, sets, up, textOnly }) => (
          <div key={block.key}>
            <div className="leading-[1.35]">
              <ExerciseName block={block} compact onOpenExercise={textOnly ? undefined : onOpenExercise} />
              {block.added_by_client && session.origin !== 'client' && (
                <span className="text-[11px] text-ink-muted"> · added by {clientName || 'the client'}</span>
              )}
            </div>
            <div className="text-[11px] leading-[1.4] text-ink-soft tabular-nums break-words">
              {textOnly ? 'Done' : sets.map((set) => setCompact(block.kind, set, unit)).join(' · ')}
              {up && arrow}
            </div>
          </div>
        ))}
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
              {textOnly ? 'Done' : sets.map((set) => formatSet(block.kind, set, unit)).join(' · ')}
              {up && arrow}
            </div>
          ) : (
            <div className="text-xs text-ink-muted">Not logged</div>
          )}
          {(!textOnly || blockSummary(block)) && (
            <div className="text-xs text-ink-muted tabular-nums break-words">
              {textOnly ? blockSummary(block) : `Target ${blockSummary(block, unit)}`}
              {dropSetNumbers(block).length ? ' · drop set' : ''}
              {places.has(block.key) ? ' · superset' : ''}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
