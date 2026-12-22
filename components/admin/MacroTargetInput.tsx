/**
 * MacroTargetInput - one small box for a client's daily carbs, fat or
 * saturated fat target, in grams. It saves when you leave it (or press
 * Enter), like the calorie and protein boxes beside it. Emptying it removes
 * the target. Anything that is not a target, or a save that failed, puts the
 * old number back, so the box never shows something that is not saved.
 */

import React, { useEffect, useState } from 'react';
import { toast } from '@/lib/toast';
import type { OptionalMacro } from '@/types';
import { MACRO_LABELS, readTargetGrams } from '@/utils/macros';

interface MacroTargetInputProps {
  macro: OptionalMacro;
  /** The saved target; null when there is none */
  value: number | null;
  /** True when it was saved */
  onSave: (grams: number | null) => Promise<boolean>;
}

const asText = (value: number | null) => (value === null ? '' : String(value));

export default function MacroTargetInput({ macro, value, onSave }: MacroTargetInputProps) {
  const [text, setText] = useState(asText(value));
  const [saving, setSaving] = useState(false);
  const { short, name } = MACRO_LABELS[macro];

  useEffect(() => setText(asText(value)), [value]);

  const save = async () => {
    const grams = readTargetGrams(text);
    if (grams === undefined) {
      toast.error('A target is a number of grams, up to 999.');
      setText(asText(value));
      return;
    }
    setText(asText(grams));
    if (grams === value) return;
    setSaving(true);
    const saved = await onSave(grams);
    setSaving(false);
    if (!saved) setText(asText(value));
  };

  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-ink-muted whitespace-nowrap">
      {short}
      <input
        type="text"
        inputMode="numeric"
        value={text}
        placeholder="none"
        aria-label={`${name} target in grams`}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        disabled={saving}
        className="w-14 px-2 py-1.5 text-right text-sm text-ink tabular-nums placeholder:text-ink-faint bg-paper-raised border border-line-strong rounded-ctrl focus:outline-none focus:ring-1 focus:ring-ink-muted"
      />
    </label>
  );
}
