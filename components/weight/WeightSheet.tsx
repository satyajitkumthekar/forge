/**
 * WeightSheet - log, change or remove the weigh-in for the day on screen.
 * One big number box (one decimal; "72,4" works too) with the kg | lbs switch
 * under it, the last weigh-in, and the last 30 days as a line with one
 * sentence on the change. Whichever unit is on screen, kilograms are saved.
 * Saving keeps the sheet open until the server answers; a failure shows here
 * and nothing is kept back to retry later.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import TrendChart from '@/components/training/TrendChart';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import UnitToggle from '@/components/ui/UnitToggle';
import { toast } from '@/lib/toast';
import { useWeightUnit } from '@/lib/weight-unit';
import { dayShort, relativeDay } from '@/utils/training';
import {
  changeOver,
  changeSentence,
  chartPoints,
  formatKg,
  formatWeight,
  lastBefore,
  parseWeight,
  typedBodyKg,
  weighInOn,
  weightIn,
  weightProblem,
  weightWords,
  windowed,
  type WeighIn,
} from '@/utils/weight';
import type { WeightUnit } from '@/utils/units';

interface WeightSheetProps {
  open: boolean;
  /** The day on screen (YYYY-MM-DD) */
  date: string;
  today: string;
  points: WeighIn[] | null;
  failed: boolean;
  onRetry: () => void;
  onSave: (date: string, kg: number) => Promise<void>;
  onRemove: (date: string) => Promise<void>;
  onClose: () => void;
}

const SAVE_FAILED = "Couldn't save. Check your connection and try again.";
const REMOVE_FAILED = "Couldn't remove it. Check your connection and try again.";

export default function WeightSheet({
  open,
  date,
  today,
  points,
  failed,
  onRetry,
  onSave,
  onRemove,
  onClose,
}: WeightSheetProps) {
  const unit = useWeightUnit();
  const existing = points ? weighInOn(points, date) : null;
  const previous = points ? lastBefore(points, date) : null;

  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // The exact kilograms behind the number in the box after a kg | lbs switch,
  // so switching there and back never shifts what was typed
  const behind = useRef<number | null>(null);
  const kgFor = (typed: number, shown: WeightUnit): number => {
    const kept = behind.current;
    if (kept != null && weightIn(kept, shown) === typed) return kept;
    return typedBodyKg(typed, shown, existing?.kg ?? null);
  };

  // Fresh each time it opens: the day's number if there is one
  useEffect(() => {
    if (!open) return;
    behind.current = null;
    setValue(existing ? formatWeight(existing.kg, unit) : '');
    setProblem(null);
    setSaveError(null);
    setBusy(false);
    setConfirmRemove(false);
    // Only when it opens or the day changes, not on every list refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, date]);

  // Switching kg | lbs with a number in the box: the same weight, in the new unit
  const shownIn = useRef(unit);
  useEffect(() => {
    const from = shownIn.current;
    shownIn.current = unit;
    if (from === unit) return;
    setProblem(null);
    const typed = parseWeight(value);
    if (typed === null) return;
    const kg = kgFor(typed, from);
    behind.current = kg;
    setValue(formatWeight(kg, unit));
    // Only when the unit is switched
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit]);

  const month = useMemo(() => (points ? windowed(points, date, 30) : []), [points, date]);
  const change = useMemo(() => changeOver(month, 30), [month]);

  const save = async () => {
    const issue = weightProblem(value, unit);
    if (issue) {
      setProblem(issue);
      return;
    }
    const kg = kgFor(parseWeight(value)!, unit);
    setBusy(true);
    setSaveError(null);
    try {
      await onSave(date, kg);
      toast.success(`Saved ${weightWords(kg, unit)}`);
      setBusy(false);
      onClose();
    } catch (err) {
      console.error('[Weight] Save failed:', err);
      setSaveError(SAVE_FAILED);
      setBusy(false);
    }
  };

  const remove = async () => {
    setConfirmRemove(false);
    setBusy(true);
    setSaveError(null);
    try {
      await onRemove(date);
      toast.success('Weigh-in removed');
      setBusy(false);
      onClose();
    } catch (err) {
      console.error('[Weight] Remove failed:', err);
      setSaveError(REMOVE_FAILED);
      setBusy(false);
    }
  };

  const dayLabel = relativeDay(date, today);
  const removeWhen = dayLabel === 'Today' || dayLabel === 'Yesterday' ? dayLabel.toLowerCase() : dayLabel;
  const loading = points === null && !failed;
  const loadFailed = points === null && failed;

  return (
    <>
      <Sheet
        open={open}
        title="Weight"
        subtitle={dayLabel}
        onClose={onClose}
        busy={busy}
        footer={
          points !== null ? (
            <>
              {existing && (
                <Button variant="secondary" onClick={() => setConfirmRemove(true)} disabled={busy}>
                  Remove
                </Button>
              )}
              <Button className="flex-1" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </>
          ) : undefined
        }
      >
        {loading && (
          <div className="pt-2 pb-1 flex flex-col items-center">
            <Skeleton className="h-16 w-40 rounded-card" />
            <Skeleton className="h-3 w-48 mt-4" />
            <Skeleton className="h-28 w-full mt-6 rounded-card" />
          </div>
        )}

        {loadFailed && (
          <div className="py-8 text-center">
            <p className="text-sm font-medium text-ink">Couldn't load your weigh-ins</p>
            <p className="text-xs text-ink-muted mt-1">Check your connection and try again.</p>
            <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
              Try again
            </Button>
          </div>
        )}

        {points !== null && (
          <div className="pt-2">
            <form
              className="flex items-end justify-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <input
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  if (problem) setProblem(null);
                  if (saveError) setSaveError(null);
                }}
                inputMode="decimal"
                enterKeyHint="done"
                autoComplete="off"
                autoFocus
                placeholder={previous ? formatWeight(previous.kg, unit) : ''}
                aria-label={`Weight in ${unit === 'lbs' ? 'pounds' : 'kilograms'} for ${dayLabel}`}
                aria-invalid={problem ? true : undefined}
                disabled={busy}
                className={`w-40 h-16 text-center text-4xl font-semibold tracking-tight tabular-nums text-ink bg-paper-inset rounded-card border outline-none transition duration-150 placeholder:text-ink-faint focus:bg-paper-raised ${
                  problem ? 'border-danger' : 'border-line focus:border-ink-muted'
                }`}
              />
              <span className="pb-3 w-7 text-base font-medium text-ink-muted">{unit}</span>
            </form>

            <div className="flex justify-center mt-3">
              <UnitToggle />
            </div>

            <p className={`text-center text-xs mt-3 ${problem ? 'text-danger' : 'text-ink-muted'}`} role={problem ? 'alert' : undefined}>
              {problem ??
                (previous ? `Last weigh-in: ${weightWords(previous.kg, unit)} on ${dayShort(previous.date)}` : 'Your first weigh-in')}
            </p>

            {month.length >= 2 && (
              <div className="mt-6 animate-fade-in">
                <div className="flex items-baseline justify-between gap-3 mb-2">
                  <div className="text-[13px] font-semibold text-ink">Last 30 days</div>
                  {change && <div className="text-xs font-medium text-ink-soft">{changeSentence(change, unit)}</div>}
                </div>
                <TrendChart points={chartPoints(month, unit)} byDate height={110} unit={unit} formatValue={formatKg} />
              </div>
            )}

            {saveError && (
              <p className="mt-4 text-center text-sm text-danger" role="alert">
                {saveError}
              </p>
            )}
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={confirmRemove}
        title={existing ? `Remove ${weightWords(existing.kg, unit)} from ${removeWhen}?` : 'Remove this weigh-in?'}
        message="You can log it again any time."
        confirmLabel="Remove"
        destructive
        onConfirm={remove}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}
