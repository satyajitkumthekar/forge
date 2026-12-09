/**
 * SessionSetsList - what a client lifted in one workout next to the coach's
 * target: "Bench press 60×10 · 60×9 · 60×8 ↑ / target 3 sets × 8-10 reps".
 * An arrow marks a set that beat the same set last time.
 * compact: the narrow day column on the Admin page.
 */

import React from 'react';
import type { TrainingSession } from '@/types/training';
import { beatLastTime, blockSummary, formatSet } from '@/utils/training';

export default function SessionSetsList({ session, compact = false }: { session: TrainingSession; compact?: boolean }) {
  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-3'}>
      {session.blocks.map((block) => {
        const sets = session.sets.filter((s) => s.block_key === block.key).sort((a, b) => a.set_index - b.set_index);
        const last = session.history[block.exercise_id]?.last;
        return (
          <div key={block.key}>
            <div className={`${compact ? 'text-[11px]' : 'text-sm'} font-medium text-ink break-words`}>{block.name}</div>
            {sets.length > 0 ? (
              <div className={`${compact ? 'text-[11px]' : 'text-sm'} text-ink-soft tabular-nums flex flex-wrap gap-x-1.5`}>
                {sets.map((set, i) => {
                  const up = beatLastTime(block.kind, set, last);
                  return (
                    <span key={set.set_index} className="whitespace-nowrap">
                      {formatSet(block.kind, set)}
                      {up && (
                        <span className="text-accent-700 font-semibold" aria-label="beat last time" title="Beat last time">
                          {' '}↑
                        </span>
                      )}
                      {i < sets.length - 1 && <span className="text-ink-faint"> ·</span>}
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className={`${compact ? 'text-[11px]' : 'text-xs'} text-ink-faint`}>Not logged</div>
            )}
            <div className={`${compact ? 'text-[10px]' : 'text-xs'} text-ink-faint tabular-nums`}>target {blockSummary(block)}</div>
          </div>
        );
      })}
    </div>
  );
}
