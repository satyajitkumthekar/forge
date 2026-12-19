/**
 * ChatInput Component - Food Logging Interface
 * ABSTRACTION: Uses api.analyzeFood() and db.rateLimit.checkFood(), never calls OpenAI directly
 */

import React, { useState } from 'react';
import { api } from '@/lib/api';
import { db } from '@/lib/database';
import type { MealTarget } from '@/utils/meal-groups';
import { foodsFromAnalysis, type AnalysisProgress, type FoodDraft } from '@/utils/plate';
import { compressForAnalysis } from '@/utils/image';
import { canKeepPhoto, FOOD_PHOTO_KEEP_DAYS } from '@/utils/food-photos';
import { toast } from '@/lib/toast';
import GrowingTextBox from '@/components/ui/GrowingTextBox';
import { useTabBarShown } from '@/utils/tab-bar';

interface ChatInputProps {
  /** The foods the analyser found, one per row to log. pendingId is the
   *  loading row from onAnalyzeStart, which they replace. Resolves false
   *  when they could not be saved, so the bar can hand the text back. */
  onFoodsLogged: (foods: FoodDraft[], pendingId?: string) => Promise<boolean | void> | boolean | void;
  /** Shows the working in the list the moment the user hits Send; returns
   *  its id. `sent` says what went to the analyser. */
  onAnalyzeStart?: (label: string, sent?: { typed: string; photo: boolean }) => string;
  /** Progress from the analyser while it is still working: the log was
   *  accepted, or a food was just found */
  onAnalyzeProgress?: (pendingId: string, step: AnalysisProgress) => void;
  /** Analysis failed: drop the loading row */
  onAnalyzeFailed?: (pendingId: string) => void;
  /** Where the next log lands; null hides the line (empty day = Meal 1) */
  mealTarget?: MealTarget | null;
  onNewMeal?: () => void;
  onClearPin?: () => void;
  /** Lets the log screen focus the field when a meal is picked */
  inputRef?: React.Ref<HTMLTextAreaElement>;
}

// Convert file to base64
const fileToBase64 = (file: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

/** How long a log waits for its photo to be stored before going on without it */
const PHOTO_WAIT_MS = 10000;

/**
 * Keep the photo a log was sent with. Gives back its path, or null when it
 * could not be kept: a photo never blocks a log, the food is saved without
 * it and the client is told. An upload that only finishes after the wait is
 * taken back out, so nothing is left behind unseen.
 */
const keepPhoto = async (photo: Blob): Promise<string | null> => {
  const upload = db.foodPhotos.upload(photo);
  const gaveUp = new Promise<null>((resolve) => setTimeout(() => resolve(null), PHOTO_WAIT_MS));
  try {
    const path = await Promise.race([upload, gaveUp]);
    if (path === null) {
      upload.then((late) => db.foodPhotos.remove([late])).catch(() => {});
    }
    return path;
  } catch (err) {
    console.error('Could not keep the photo:', err);
    return null;
  }
};

export default function ChatInput({ onFoodsLogged, onAnalyzeStart, onAnalyzeProgress, onAnalyzeFailed, mealTarget, onNewMeal, onClearPin, inputRef }: ChatInputProps) {
  const tabBarShown = useTabBarShown();
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<string | null>(null);
  // The shrunk photo itself: what the analyser reads is what is kept
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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
        const shrunk = await compressForAnalysis(file);
        const base64 = await fileToBase64(shrunk);
        setImage(base64);
        setPhoto(shrunk);
        setImagePreview(URL.createObjectURL(file));
        setError('');
      } catch (err) {
        setError('Error loading image');
        console.error(err);
      }
    }
  };

  const resetImage = () => {
    setImage(null);
    setPhoto(null);
    setImagePreview(null);
    const fileInput = document.getElementById('chat-image-input') as HTMLInputElement;
    if (fileInput) fileInput.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Only Send waits on the analysis; typing the next item stays open
    if (loading) return;

    if (!description.trim() && !image) {
      setError('Please provide either a description or an image');
      return;
    }

    // Take what was sent and clear the bar right away; the list shows a
    // loading row in its place until the numbers come back
    const sentDescription = description;
    const sentImage = image;
    const sentPhoto = photo;
    const sentPreview = imagePreview;
    const pendingId = onAnalyzeStart?.(sentDescription.trim() || 'Photo', {
      typed: sentDescription.trim(),
      photo: Boolean(sentImage),
    });
    setDescription('');
    resetImage();

    setLoading(true);
    setError('');

    // Put a failed item back in the bar (unless the user already started
    // the next one) so retrying is one tap
    const fail = (message: string) => {
      if (pendingId) onAnalyzeFailed?.(pendingId);
      setError(message);
      setDescription((current) => current || sentDescription);
      if (sentImage) {
        setImage((current) => current ?? sentImage);
        setPhoto((current) => current ?? sentPhoto);
        setImagePreview((current) => current ?? sentPreview);
      }
    };

    try {
      // Check rate limit BEFORE making API call (using abstraction)
      const canProceed = await db.rateLimit.checkFood();

      if (!canProceed) {
        const status = await db.rateLimit.getStatus();
        fail(`Rate limit reached (${status.calls_used}/${status.calls_limit}). Resets at ${new Date(status.resets_at).toLocaleTimeString()}`);
        return;
      }

      // Call API using abstraction (API key is safe on server!). Progress
      // is passed up as it happens, so the list shows the working instead
      // of a blank wait.
      const analysis = await api.analyzeFoodLive(sentDescription, sentImage || undefined, (step) => {
        if (pendingId) onAnalyzeProgress?.(pendingId, step);
      });

      // Success - pass the foods to the parent: one row per food on the
      // plate, each with its own numbers (carbs, fat and saturated fat are
      // saved for everyone and shown only to those switched on; unknown stays
      // null, never zero).
      let foods = foodsFromAnalysis(analysis, sentDescription);

      // The photo is kept with the log, now that the numbers are back: the
      // same shrunk picture the analyser read. Every food from it points at
      // the one file.
      const photoPath = sentPhoto && canKeepPhoto(sentPhoto) ? await keepPhoto(sentPhoto) : null;
      if (photoPath) foods = foods.map((food) => ({ ...food, photo_path: photoPath }));

      const saved = await onFoodsLogged(foods, pendingId);
      if (saved === false) {
        // Not saved: say so and hand the text and photo back, so sending it
        // again is one tap. Nothing is kept to save later, the photo included.
        if (photoPath) db.foodPhotos.remove([photoPath]).catch(() => {});
        fail('Could not save this. Please send it again.');
      } else if (sentImage && !photoPath) {
        toast.info('Your food is logged. The photo could not be kept.');
      }
    } catch (err) {
      console.error('Food analysis error:', err);
      fail(err instanceof Error ? err.message : 'Failed to analyze food. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const clearImage = resetImage;

  return (
    // In-flow footer: the parent screen's flex column pins it above the tab
    // bar, so no fixed positioning or tab-bar-height guesses are needed.
    // With no tab bar it is the bottom of the screen, so it keeps clear of
    // the iPhone home indicator itself.
    <div
      className="bg-paper border-t border-line"
      style={tabBarShown ? undefined : { paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="max-w-7xl mx-auto px-3 py-2">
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
          <div className="mb-2 flex items-center gap-3">
            <div className="relative flex-shrink-0">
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
            {/* Said before it is sent: the photo is kept, and who sees it */}
            <span className="text-xs text-ink-muted leading-snug animate-fade-in">
              Saved with your log for {FOOD_PHOTO_KEEP_DAYS} days. Your coach can see it.
            </span>
          </div>
        )}

        {/* Meal target: where the next item goes, with one-tap overrides */}
        {mealTarget && (
          <div className="-mt-1 mb-1.5 min-h-[32px] flex items-center justify-between gap-2">
            <span key={mealTarget.label} className="text-xs text-ink-muted tabular-nums truncate animate-fade-in">
              {mealTarget.label}
            </span>
            {mealTarget.mode === 'auto' ? (
              <button
                type="button"
                onClick={onNewMeal}
                disabled={mealTarget.isNew}
                className={`flex-shrink-0 min-h-[32px] px-2.5 -mr-1 flex items-center gap-1 text-xs font-medium text-ink-soft hover:text-ink hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150 disabled:opacity-0 disabled:pointer-events-none`}
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 5v14m-7-7h14" />
                </svg>
                New meal
              </button>
            ) : (
              <button
                type="button"
                onClick={onClearPin}
                aria-label="Back to automatic meals"
                className="flex-shrink-0 min-w-[32px] min-h-[32px] -mr-1 flex items-center justify-center text-ink-muted hover:text-ink hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150 animate-fade-in"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        )}

        {/* Input Bar: the buttons stay level with the last line as the
            text box grows */}
        <form onSubmit={handleSubmit} className="flex items-end gap-2">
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
              id="chat-image-input"
              type="file"
              accept="image/*"
              onChange={handleImageChange}
              className="hidden"
            />
          </label>

          {/* Text Input: wraps and grows up to five lines */}
          <GrowingTextBox
            value={description}
            onChange={setDescription}
            inputRef={inputRef}
            placeholder={mealTarget?.mode === 'pinned' ? `Add to Meal ${mealTarget.number}…` : 'What did you eat?'}
          />

          {/* Log Button: the one filled button on Track. While the food is
              being worked out it keeps its width and shows a spinner. */}
          <button
            type="submit"
            disabled={loading || (!description.trim() && !image)}
            aria-label={loading ? 'Working it out' : undefined}
            className="relative flex-shrink-0 h-11 px-[18px] bg-ink hover:bg-ink-soft text-white rounded-full transition duration-150 ease-out active:scale-[0.97] disabled:bg-ink-faint disabled:cursor-not-allowed disabled:active:scale-100 font-medium text-[15px] flex items-center justify-center"
          >
            <span className={loading ? 'invisible' : undefined}>Log</span>
            {loading && (
              <svg className="absolute animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}

/**
 * Key Abstractions Used:
 *
 * ✅ api.analyzeFood() - Calls Next.js API route (OpenAI key is safe!)
 * ✅ db.rateLimit.checkFood() - Checks rate limit via database abstraction
 * ✅ Native web file input - Cross-browser compatible
 * ✅ Tailwind CSS - Clean, responsive styling
 *
 * NEVER directly calls OpenAI or Supabase!
 */
