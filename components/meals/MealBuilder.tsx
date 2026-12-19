/**
 * MealBuilder - full-screen takeover for creating/editing a saved meal.
 * Mirrors the Track logging experience: analyze bar (ChatInput clone) appends
 * items to a local draft instead of logging them.
 * ABSTRACTION: Uses api.analyzeFood(), db.rateLimit and db.meals only.
 */

import React, { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { db, type FoodItemInput } from '@/lib/database';
import { toast } from '@/lib/toast';
import { useCountUp } from '@/utils/use-count-up';
import { useMacroVisibility } from '@/utils/use-macro-visibility';
import { groupOptionalLine, optionalLine } from '@/utils/macros';
import { foodsFromAnalysis } from '@/utils/plate';
import { compressForAnalysis } from '@/utils/image';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import GrowingTextBox from '@/components/ui/GrowingTextBox';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import type { Meal } from '@/types';

interface MealBuilderProps {
  /** When set, the builder edits this meal; otherwise it creates a new one */
  meal?: Meal;
  onSaved: (meal: Meal) => void;
  onCancel: () => void;
}

/** Draft items carry a local uid so removals keep stable React keys */
type DraftItem = FoodItemInput & { uid: string };

const makeUid = () => `draft_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

// Convert file to base64 (same helper as ChatInput)
const fileToBase64 = (file: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

export default function MealBuilder({ meal, onSaved, onCancel }: MealBuilderProps) {
  // Which of the five numbers staff let this person see
  const visibility = useMacroVisibility();
  const showsCalPro = visibility.calories || visibility.protein;
  const [name, setName] = useState(meal?.name ?? '');
  const [items, setItems] = useState<DraftItem[]>(() =>
    (meal?.items ?? []).map(({ name: itemName, calories, protein, carbs, fat, saturated_fat, description }) => ({
      uid: makeUid(),
      name: itemName,
      calories,
      protein,
      carbs,
      fat,
      saturated_fat,
      description,
    }))
  );
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // Analyze bar state (mirrors ChatInput)
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');

  // Snapshot of the initial draft so back only confirms on real changes
  const initialDraftRef = useRef(
    JSON.stringify({
      name: meal?.name ?? '',
      items: (meal?.items ?? []).map(({ name: n, calories, protein, description: d }) => ({ n, calories, protein, d })),
    })
  );
  const isDirty =
    JSON.stringify({
      name,
      items: items.map(({ name: n, calories, protein, description: d }) => ({ n, calories, protein, d })),
    }) !== initialDraftRef.current;

  const totalCalories = items.reduce((sum, item) => sum + item.calories, 0);
  const totalProtein = Math.round(items.reduce((sum, item) => sum + item.protein, 0) * 10) / 10;
  const shownCalories = useCountUp(totalCalories);
  const shownProtein = useCountUp(totalProtein, { decimals: 1 });
  // Only when every item has the numbers; a partial total would read as the
  // whole meal
  const totalOptional = groupOptionalLine(items, visibility);

  const canSave = name.trim().length > 0 && items.length >= 1;

  const handleBack = () => {
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onCancel();
  };

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        setError('Please select a valid image file');
        return;
      }
      if (file.size > 10 * 1024 * 1024) { // 10MB limit
        setError('Image size must be less than 10MB');
        return;
      }

      try {
        // Sent smaller than it was taken; the preview stays the original
        const base64 = await fileToBase64(await compressForAnalysis(file));
        setImage(base64);
        setImagePreview(URL.createObjectURL(file));
        setError('');
      } catch (err) {
        setError('Error loading image');
        console.error(err);
      }
    }
  };

  const clearImage = () => {
    setImage(null);
    setImagePreview(null);
    const fileInput = document.getElementById('meal-builder-image-input') as HTMLInputElement;
    if (fileInput) fileInput.value = '';
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!description.trim() && !image) {
      setError('Please provide either a description or an image');
      return;
    }

    setAnalyzing(true);
    setError('');

    try {
      // Check rate limit BEFORE making API call (using abstraction)
      const canProceed = await db.rateLimit.checkFood();

      if (!canProceed) {
        const status = await db.rateLimit.getStatus();
        setError(`Rate limit reached (${status.calls_used}/${status.calls_limit}). Resets at ${new Date(status.resets_at).toLocaleTimeString()}`);
        setAnalyzing(false);
        return;
      }

      // Call API using abstraction (API key is safe on server!)
      const analysis = await api.analyzeFood(description, image || undefined);

      // Success - append to the local draft instead of logging: one item
      // per food the analyser found. Carbs, fat and saturated fat are kept for
      // everyone and shown only to those switched on; unknown stays null,
      // never zero.
      const found = foodsFromAnalysis(analysis, description);
      setItems((prev) => [
        ...prev,
        ...found.map((food) => ({
          uid: makeUid(),
          name: food.name,
          calories: food.calories,
          protein: food.protein,
          carbs: food.carbs,
          fat: food.fat,
          saturated_fat: food.saturated_fat,
          description: food.description,
        })),
      ]);

      // Reset form
      setDescription('');
      setImage(null);
      setImagePreview(null);
      const fileInput = document.getElementById('meal-builder-image-input') as HTMLInputElement;
      if (fileInput) fileInput.value = '';

    } catch (err) {
      console.error('Food analysis error:', err);
      setError(err instanceof Error ? err.message : 'Failed to analyze food. Please try again.');
    } finally {
      setAnalyzing(false);
    }
  };

  const removeItem = (uid: string) => {
    setItems((prev) => prev.filter((item) => item.uid !== uid));
  };

  const handleSave = async () => {
    if (saving || !canSave) return;

    setSaving(true);
    try {
      const payload: FoodItemInput[] = items.map(({ name: itemName, calories, protein, carbs, fat, saturated_fat, description: itemDescription }) => ({
        name: itemName,
        calories,
        protein,
        carbs,
        fat,
        saturated_fat,
        description: itemDescription,
      }));

      const saved = meal
        ? await db.meals.update(meal.id, name.trim(), payload)
        : await db.meals.create(name.trim(), payload);

      toast.success('Meal saved');
      onSaved(saved);
    } catch (err) {
      console.error('Error saving meal:', err);
      toast.error('Could not save meal. Please try again.');
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-paper">
      {/* Header on the page (same chrome as Settings) */}
      <header className="px-4 md:px-6 lg:px-8">
        <div className="max-w-2xl mx-auto flex items-center h-[52px] pt-2">
          <button
            onClick={handleBack}
            className="w-11 h-11 -ml-3 flex-shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150"
            aria-label="Back"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <h1 className="text-[17px] md:text-xl font-semibold tracking-[-0.01em] text-ink">{meal ? 'Edit meal' : 'New meal'}</h1>
        </div>
      </header>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 md:px-6 lg:px-8 pt-3 pb-4">
        <div className="max-w-2xl mx-auto space-y-4">
          <Input
            id="meal-builder-name"
            label="Meal name"
            placeholder='e.g. "Chicken curry lunch"'
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
          />

          {/* Running totals strip: one number per visible switch, then the
              small line of optional numbers beneath */}
          {items.length >= 1 && (showsCalPro || totalOptional) && (
            <div className="animate-fade-in">
              {showsCalPro && (
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs text-ink-muted">Total ·</span>
                  {visibility.calories && (
                    <>
                      <span className="text-lg font-semibold tracking-tight tabular-nums text-ink">{shownCalories}</span>
                      <span className="text-xs text-ink-muted">{visibility.protein ? 'cal ·' : 'cal'}</span>
                    </>
                  )}
                  {visibility.protein && (
                    <>
                      <span className="text-lg font-semibold tracking-tight tabular-nums text-ink">{shownProtein}g</span>
                      <span className="text-xs text-ink-muted">pro</span>
                    </>
                  )}
                </div>
              )}
              {totalOptional && (
                <div className="mt-0.5 text-xs text-ink-muted tabular-nums">
                  {showsCalPro ? totalOptional : `Total · ${totalOptional}`}
                </div>
              )}
            </div>
          )}

          {/* Draft items */}
          {items.length === 0 ? (
            <Card>
              <EmptyState
                icon={
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                  </svg>
                }
                title="No items yet"
                subtitle="Add your first item below"
              />
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-line-divider">
                    <th className="text-left py-2.5 px-3 text-xs font-medium text-ink-muted">Food</th>
                    {visibility.calories && (
                      <th className="text-center py-2.5 px-2 text-xs font-medium text-ink-muted whitespace-nowrap">Cal</th>
                    )}
                    {visibility.protein && (
                      <th className="text-center py-2.5 px-2 text-xs font-medium text-ink-muted whitespace-nowrap">Pro</th>
                    )}
                    <th className="w-14"></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const itemOptional = optionalLine(item, visibility);
                    return (
                    <tr key={item.uid} className="border-b border-line-divider last:border-b-0 hover:bg-paper-inset/50 transition-colors animate-entry-in">
                      <td className="py-3 px-3">
                        <div className="text-ink text-sm">{item.name}</div>
                        {itemOptional && (
                          <div className="mt-0.5 text-xs text-ink-muted tabular-nums">{itemOptional}</div>
                        )}
                      </td>
                      {visibility.calories && (
                        <td className="py-3 px-2 text-center">
                          <div className="text-sm font-medium text-ink tabular-nums">{item.calories}</div>
                        </td>
                      )}
                      {visibility.protein && (
                        <td className="py-3 px-2 text-center">
                          <div className="text-[13px] text-ink-muted tabular-nums">{item.protein}g</div>
                        </td>
                      )}
                      <td className="py-1.5 px-2 text-right">
                        <div className="flex items-center justify-end">
                          <button
                            onClick={() => removeItem(item.uid)}
                            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-ink-faint hover:text-danger hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
                            title="Remove"
                            aria-label="Remove item"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      </div>

      {/* Analyze bar + footer (bottom of the builder layout) */}
      <div
        className="bg-paper border-t border-line"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="max-w-2xl mx-auto px-3 py-2">
          {/* Error Message */}
          {error && (
            <div className="mb-2 bg-danger-soft border border-danger/20 text-danger px-2.5 py-1.5 rounded-ctrl text-xs flex items-start gap-1.5">
              <svg className="w-3 h-3 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span>{error}</span>
            </div>
          )}

          {/* Image Preview (if any) */}
          {imagePreview && (
            <div className="mb-2 relative inline-block">
              <img
                src={imagePreview}
                alt="Preview"
                className="h-16 w-16 object-cover rounded-ctrl border border-line"
              />
              <button
                type="button"
                onClick={clearImage}
                aria-label="Remove photo"
                className="absolute -top-1.5 -right-1.5 p-1 bg-paper-raised text-ink-soft hover:text-danger active:text-danger rounded-full border border-line"
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}

          {/* Input Bar */}
          <form onSubmit={handleAnalyze} className="flex items-end gap-2">
            {/* Image Upload Button */}
            <label
              aria-label="Add a photo"
              className="flex-shrink-0 w-11 h-11 flex items-center justify-center rounded-full bg-paper-inset hover:bg-paper-deep active:bg-paper-deep text-ink cursor-pointer transition duration-150"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M4 8h3l2-3h6l2 3h3v11H4z" />
                <circle cx="12" cy="13" r="3.5" strokeWidth={1.7} />
              </svg>
              <input
                id="meal-builder-image-input"
                type="file"
                accept="image/*"
                onChange={handleImageChange}
                className="hidden"
                disabled={analyzing}
              />
            </label>

            {/* Text Input: wraps and grows up to five lines */}
            <GrowingTextBox
              value={description}
              onChange={setDescription}
              placeholder="What's in this meal?"
              disabled={analyzing}
            />

            {/* Add Button: works out the items, as Log does on Track. While
                it works it keeps its width and shows a spinner. */}
            <button
              type="submit"
              disabled={analyzing || (!description.trim() && !image)}
              aria-label={analyzing ? 'Working it out' : undefined}
              className="relative flex-shrink-0 h-11 px-[18px] bg-ink hover:bg-ink-soft text-white rounded-full transition duration-150 ease-out active:scale-[0.97] disabled:bg-ink-faint disabled:cursor-not-allowed disabled:active:scale-100 font-medium text-[15px] flex items-center justify-center"
            >
              <span className={analyzing ? 'invisible' : undefined}>Add</span>
              {analyzing && (
                <svg className="absolute animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
              )}
            </button>
          </form>

          {/* Footer: Save */}
          <div className="mt-2">
            <Button fullWidth onClick={handleSave} disabled={!canSave || saving}>
              {saving ? 'Saving…' : 'Save meal'}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDiscard}
        title="Discard this meal?"
        message="Your changes won't be saved."
        confirmLabel="Discard"
        destructive
        onConfirm={() => {
          setConfirmDiscard(false);
          onCancel();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </div>
  );
}
