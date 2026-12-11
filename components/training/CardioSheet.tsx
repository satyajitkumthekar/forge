/**
 * CardioSheet - log the cardio habit for one day: minutes, pre-filled with
 * what was logged or the coach's target. Clear removes the day's tick.
 * Saves straight away; a failure shows here and nothing is retried.
 */

import React, { useEffect, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { db } from '@/lib/database';
import { parseWhole, trainingErrorMessage } from '@/utils/training';
import { dayTitle } from '@/utils/training-workout';

interface CardioSheetProps {
  open: boolean;
  date: string;
  /** The coach's minutes for this day, if it's a cardio day */
  target: number | null;
  /** Minutes already logged, if any */
  logged: number | null;
  onClose: () => void;
  onSaved: (minutes: number | null) => void;
}

export default function CardioSheet({ open, date, target, logged, onClose, onSaved }: CardioSheetProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setValue(String(logged ?? target ?? ''));
      setError(null);
      setBusy(false);
    }
  }, [open, logged, target]);

  const save = async () => {
    const minutes = parseWhole(value);
    if (minutes == null || minutes < 1 || minutes > 600) {
      setError('Enter the minutes, from 1 to 600.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await db.training.setCardio(date, minutes);
      onSaved(minutes);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save. Check your connection and try again."));
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true);
    setError(null);
    try {
      await db.training.clearCardio(date);
      onSaved(null);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't clear it. Check your connection and try again."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      title="Cardio"
      subtitle={`${dayTitle(date)}${target ? ` · target ${target} min` : ''}`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {logged != null && (
            <Button variant="text" className="px-3" onClick={clear} disabled={busy}>
              Clear
            </Button>
          )}
          <Button className="flex-1 min-h-[48px]" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Input
          id="cardio-minutes"
          label="How many minutes?"
          inputMode="numeric"
          enterKeyHint="done"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          unit="min"
          error={error ?? undefined}
          hint="Any steady cardio counts: walking, bike, rower, stairs."
        />
      </form>
    </Sheet>
  );
}
