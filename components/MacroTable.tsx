/**
 * MacroTable Component - the day's food log
 * One flat card per meal segment ("Meal 1, 2, 3"), its foods split by
 * dividers, under a one-line header with its time and totals. Tapping a
 * meal's header (or its "Add to this meal" words) pins it as the target for
 * the next log; in selection mode it selects the whole meal. Rows keep their
 * small duplicate and delete icons, drawn faint.
 * Optional selection mode lets the user save entries as a reusable meal.
 * While the AI works on a log, its place in the list shows the working
 * (WorkingBlock). Once saved, a food the AI analysed opens a short note of
 * how it was worked out when its name is tapped; a food logged from a photo
 * shows that photo there too (kept 30 days, see utils/food-photos.ts).
 */

import React, { useMemo, useState } from 'react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import NameMealDialog from '@/components/meals/NameMealDialog';
import FoodPhotoViewer from '@/components/FoodPhotoViewer';
import WorkingBlock, { type WorkingState } from '@/components/WorkingBlock';
import type { FoodItemInput } from '@/lib/database';
import type { FoodEntry, MacroVisibility } from '@/types';
import { formatMealTime, type MealGroup } from '@/utils/meal-groups';
import { useCountUp } from '@/utils/use-count-up';
import { groupOptionalLine, optionalLine, showsOptional, DEFAULT_MACRO_VISIBILITY } from '@/utils/macros';
import { workedOutLine } from '@/utils/plate';
import { deletedInLine, photoPathOf } from '@/utils/food-photos';
import { useFoodPhotoUrls } from '@/utils/use-food-photo-urls';

interface MacroTableProps {
  entries: FoodEntry[];
  /** Rows in `meals` the AI is still analyzing: shown loading, not selectable */
  pendingIds?: Set<string>;
  onDeleteEntry: (entryId: string) => void;
  onDuplicateEntry: (entryId: string) => void;
  /** When provided (with ≥2 entries), enables "Select → Save as meal" */
  onSaveAsMeal?: (name: string, items: FoodItemInput[]) => void;
  /** The day's entries split into meal segments (utils/meal-groups.ts) */
  meals: MealGroup[];
  /** Meal the next log joins; null when the next log starts a new meal */
  targetGroupId: string | null;
  /** True when the target was picked by the user (vs the 60-minute rule) */
  pinned: boolean;
  onPickMeal: (groupId: string) => void;
  /** Which numbers this person sees. Calories and protein are the two
   *  columns; carbs, fat and saturated fat are one small line under each
   *  food and meal. */
  visibility?: MacroVisibility;
  /** Remove the photo some foods were logged from (the foods stay as
   *  they are). Left out, a photo can only be looked at. */
  onRemovePhoto?: (path: string) => void;
  /** The analyser's live working, by loading-row id. A loading row with an
   *  entry here shows it in place of the plain loading row. */
  working?: Record<string, WorkingState>;
  /** Ids of the rows that just landed together, in order: they come in one
   *  after another */
  landed?: string[];
}

interface MealHeaderProps {
  meal: MealGroup;
  /** Gets the next item automatically (60-minute rule) */
  isAutoTarget: boolean;
  /** The user picked this meal for the next item */
  isPinned: boolean;
  selecting: boolean;
  onClick: () => void;
  visibility: MacroVisibility;
}

function MealHeader({ meal, isAutoTarget, isPinned, selecting, onClick, visibility }: MealHeaderProps) {
  const shownCalories = useCountUp(meal.calories);
  const shownProtein = useCountUp(meal.protein, { decimals: 1 });
  const time = formatMealTime(meal);
  // Only once every food in the meal has the numbers (a row still loading,
  // or an older food without them, would make this a partial total)
  const optional = groupOptionalLine(meal.entries, visibility);
  // "8:12 AM · 445 kcal · 37g", each part kept whole if the line wraps
  const meta = [
    time,
    visibility.calories ? `${shownCalories.toLocaleString('en-US')} kcal` : null,
    visibility.protein ? `${shownProtein}g` : null,
  ]
    .filter(Boolean)
    .map((part) => (part as string).replace(/ /g, ' '))
    .join(' · ');

  return (
    <div
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      tabIndex={0}
      role="button"
      aria-pressed={isPinned}
      aria-label={
        selecting
          ? `Select all of Meal ${meal.number}`
          : isPinned
            ? `Meal ${meal.number}, ${time}. Your next item goes here. Tap to cancel`
            : `Meal ${meal.number}, ${time}. Add to this meal`
      }
      className="flex items-baseline justify-between gap-3 px-0.5 pt-3.5 pb-1.5 cursor-pointer select-none rounded-ctrl outline-none focus-visible:ring-1 focus-visible:ring-ink-muted"
    >
      <div className="min-w-0">
        <div className="text-xs text-ink-muted tabular-nums">
          {isAutoTarget && !selecting && (
            <span
              className="inline-block w-1.5 h-1.5 mr-1.5 rounded-full bg-ink align-[2px] animate-fade-in"
              aria-hidden="true"
            />
          )}
          <span className="text-[13px] font-semibold text-ink">Meal {meal.number}</span> · {meta}
        </div>
        {optional && <div className="mt-0.5 text-xs text-ink-muted tabular-nums animate-fade-in">{optional}</div>}
      </div>

      {/* The whole header is the tap target; the words name the action */}
      {selecting ? (
        <span className="text-xs font-medium text-ink-muted whitespace-nowrap">Select meal</span>
      ) : (
        !isAutoTarget && (
          <span
            key={isPinned ? 'pinned' : 'add'}
            className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap flex-shrink-0 animate-fade-in transition-colors duration-150 ${
              isPinned ? 'text-ink' : 'text-ink-soft'
            }`}
          >
            {isPinned && (
              <svg className="w-3 h-3 flex-shrink-0 self-center" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.75} d="M5 13l4 4L19 7" />
              </svg>
            )}
            {isPinned ? 'Adding here' : 'Add to this meal'}
          </span>
        )
      )}
    </div>
  );
}

const NO_PENDING = new Set<string>();
const NO_WORKING: Record<string, WorkingState> = {};
const NO_LANDED: string[] = [];
/** Gap between rows that land together */
const LANDING_STEP_MS = 70;

export default function MacroTable({
  entries,
  pendingIds = NO_PENDING,
  onDeleteEntry,
  onDuplicateEntry,
  onSaveAsMeal,
  meals,
  targetGroupId,
  pinned,
  onPickMeal,
  visibility = DEFAULT_MACRO_VISIBILITY,
  onRemovePhoto,
  working: liveWorking = NO_WORKING,
  landed = NO_LANDED,
}: MacroTableProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  // Foods whose note of how they were worked out is open
  const [openNotes, setOpenNotes] = useState<Set<string>>(new Set());
  const toggleNote = (entryId: string) =>
    setOpenNotes((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });

  // The photo a food was logged from sits under its note. Links are only
  // asked for once a note is open, so a closed log costs nothing.
  const openPhotoPaths = useMemo(() => {
    if (selecting) return [];
    const paths = new Set<string>();
    for (const entry of entries) {
      if (!openNotes.has(entry.id)) continue;
      const path = photoPathOf(entry);
      if (path) paths.add(path);
    }
    return [...paths];
  }, [entries, openNotes, selecting]);
  const photoUrls = useFoodPhotoUrls(openPhotoPaths);
  const [viewing, setViewing] = useState<{ path: string; created_at: string; title: string } | null>(null);
  const viewingUrl = viewing ? photoUrls[viewing.path] : null;

  // A small picture that opens large. Every food from one plate shows the
  // same photo.
  const renderPhoto = (entry: FoodEntry, path: string, mealNumber: number, underNote: boolean) => {
    const url = photoUrls[path];
    const gap = underNote ? 'mt-2' : 'mt-0.5';
    if (url === undefined) return <Skeleton className={`${gap} w-11 h-11 rounded-ctrl`} />;
    // The file is gone. Under a note there is nothing to add; on its own,
    // say so rather than open onto nothing.
    if (url === null) {
      return underNote ? null : <div className="text-xs text-ink-muted leading-snug">This photo is no longer kept.</div>;
    }
    return (
      <button
        type="button"
        onClick={() => setViewing({ path, created_at: entry.created_at, title: `Meal ${mealNumber}` })}
        aria-label={`View the photo of Meal ${mealNumber}`}
        className={`${gap} w-full flex items-center gap-3 text-left rounded-ctrl outline-none focus-visible:ring-1 focus-visible:ring-ink-muted animate-fade-in`}
      >
        <img src={url} alt="" className="w-11 h-11 rounded-ctrl object-cover flex-shrink-0 border border-line" />
        <span className="min-w-0">
          <span className="block text-[13px] font-medium text-ink">Photo</span>
          <span className="block text-xs text-ink-muted leading-snug">
            Your coach can see it. {deletedInLine(entry.created_at)}.
          </span>
        </span>
      </button>
    );
  };

  const handleDuplicate = (entryId: string) => {
    onDuplicateEntry(entryId);
  };

  const canSelect = onSaveAsMeal !== undefined && entries.length >= 2;

  const startSelecting = () => {
    setSelectedIds(new Set());
    setSelecting(true);
  };

  const exitSelecting = () => {
    setSelecting(false);
    setSelectedIds(new Set());
  };

  const toggleSelected = (entryId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) {
        next.delete(entryId);
      } else {
        next.add(entryId);
      }
      return next;
    });
  };

  // Selection mode: a meal's header selects all of it, or clears it if
  // every item is already selected
  const toggleMealSelected = (meal: MealGroup) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const saved = meal.entries.filter((entry) => !pendingIds.has(entry.id));
      const allSelected = saved.every((entry) => next.has(entry.id));
      saved.forEach((entry) => (allSelected ? next.delete(entry.id) : next.add(entry.id)));
      return next;
    });
  };


  const handleNameSave = (name: string) => {
    const items: FoodItemInput[] = entries
      .filter((entry) => selectedIds.has(entry.id))
      .map(({ name: entryName, calories, protein, carbs, fat, saturated_fat, description }) => ({
        name: entryName,
        calories,
        protein,
        carbs,
        fat,
        saturated_fat,
        description,
      }));

    setNameDialogOpen(false);
    exitSelecting();
    onSaveAsMeal?.(name, items);
  };

  // Numbers still on the way. A food sent from the chat box shows the
  // analyser's working. A shortcut waiting on its optional numbers shows the
  // text with a spinner, and shimmer wherever this person's numbers will land.
  const renderPendingRow = (entry: FoodEntry) => {
    const live = liveWorking[entry.id];
    if (live) {
      return (
        <li key={entry.id} className="animate-entry-in">
          <WorkingBlock state={live} />
        </li>
      );
    }

    return (
      <li
        key={entry.id}
        aria-busy="true"
        className="flex items-center pl-3.5 pr-0.5 min-h-[46px] animate-entry-in"
      >
        <div className="flex-1 min-w-0 py-[7px] pr-2">
          <div className="flex items-center gap-2">
            <svg className="animate-spin h-3.5 w-3.5 flex-shrink-0 text-ink-faint" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            <span className="text-sm text-ink-muted leading-[1.3] break-words min-w-0">{entry.name}</span>
          </div>
          {/* Indented past the spinner so it sits where the line will */}
          {showsOptional(visibility) && <Skeleton className="mt-1.5 ml-[22px] h-3 w-28" />}
        </div>

        {(visibility.calories || visibility.protein) && (
          <div className="flex items-center shrink-0" aria-hidden="true">
            {visibility.calories && (
              <span className="w-[38px] flex justify-end">
                <Skeleton className="h-3.5 w-7" />
              </span>
            )}
            {visibility.protein && (
              <span className="w-9 flex justify-end">
                <Skeleton className="h-3.5 w-6" />
              </span>
            )}
          </div>
        )}

        {/* Same width as the duplicate/delete pair so columns stay aligned */}
        <div className="w-[66px] shrink-0" aria-hidden="true" />
      </li>
    );
  };

  const renderEntryRow = (entry: FoodEntry, mealNumber: number) => {
    if (pendingIds.has(entry.id)) return renderPendingRow(entry);
    const isSelected = selectedIds.has(entry.id);
    const optional = optionalLine(entry, visibility);
    // How the AI worked this food out (the portion, and anything else it
    // assumed). Opened by tapping the food's name; shortcuts and older rows
    // have none, so their name stays plain text.
    const note = selecting ? null : workedOutLine(entry.analysis);
    // The photo it was logged from opens with the note (or on its own)
    const photoPath = selecting ? null : photoPathOf(entry);
    const opens = note !== null || photoPath !== null;
    const noteOpen = opens && openNotes.has(entry.id);
    const landedAt = landed.indexOf(entry.id);
    // The name split before its last word, which the arrow is kept beside.
    // A very long last word is left free to wrap rather than overflow.
    const lastSpace = entry.name.lastIndexOf(' ');
    const nameHead = lastSpace >= 0 ? entry.name.slice(0, lastSpace + 1) : '';
    const nameTail = lastSpace >= 0 ? entry.name.slice(lastSpace + 1) : entry.name;
    const nameGlued = nameTail.length <= 24;
    return (
      <li
        key={entry.id}
        onClick={selecting ? () => toggleSelected(entry.id) : undefined}
        style={landedAt > 0 ? { animationDelay: `${landedAt * LANDING_STEP_MS}ms` } : undefined}
        className={`animate-entry-in transition-colors duration-150 ${
          selecting ? 'cursor-pointer active:bg-paper-inset/60' : ''
        } ${isSelected ? 'bg-paper-inset/60' : ''}`}
      >
        <div className="flex items-center pl-3.5 pr-0.5 min-h-[46px]">
          {opens ? (
            <button
              type="button"
              onClick={() => toggleNote(entry.id)}
              aria-expanded={noteOpen}
              aria-label={`${entry.name}. ${noteOpen ? 'Hide' : 'Show'} ${note !== null ? 'how this was worked out' : 'the photo'}`}
              className="flex-1 min-w-0 py-[7px] pr-2 text-left rounded-ctrl outline-none focus-visible:ring-1 focus-visible:ring-ink-muted"
            >
              {/* The arrow stays with the last word, so a long name never
                  leaves it on a line of its own */}
              <span className="text-sm text-ink leading-[1.3] break-words">
                {nameHead}
                <span className={nameGlued ? 'whitespace-nowrap' : undefined}>
                  {nameTail}
                  <svg
                    className={`inline-block align-[-2px] ml-1 w-3.5 h-3.5 text-ink-faint transition-transform duration-150 ${
                      noteOpen ? 'rotate-180' : ''
                    }`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </span>
              </span>
              {optional && <span className="block mt-0.5 text-xs text-ink-muted tabular-nums">{optional}</span>}
            </button>
          ) : (
            <div className="flex-1 min-w-0 py-[7px] pr-2">
              <div className="text-sm text-ink leading-[1.3] break-words">{entry.name}</div>
              {optional && <div className="mt-0.5 text-xs text-ink-muted tabular-nums">{optional}</div>}
            </div>
          )}

          {(visibility.calories || visibility.protein) && (
            <div className="flex items-baseline shrink-0 tabular-nums">
              {visibility.calories && (
                <span className="min-w-[38px] text-right text-sm font-medium text-ink">{entry.calories}</span>
              )}
              {visibility.protein && (
                <span className="min-w-[36px] pl-1 text-right text-[13px] text-ink-muted">{entry.protein}g</span>
              )}
            </div>
          )}

          {selecting ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleSelected(entry.id);
              }}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-ctrl transition duration-150"
              role="checkbox"
              aria-checked={isSelected}
              aria-label={isSelected ? `Deselect ${entry.name}` : `Select ${entry.name}`}
            >
              <span
                className={`w-5 h-5 rounded-full border flex items-center justify-center transition duration-150 ${
                  isSelected ? 'bg-ink border-ink' : 'bg-paper-raised border-line-strong'
                }`}
              >
                {isSelected && (
                  <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </span>
            </button>
          ) : (
            <div className="flex items-center self-stretch shrink-0">
              <button
                onClick={() => handleDuplicate(entry.id)}
                className="w-[34px] self-stretch min-h-[44px] flex items-center justify-center text-ink-faint hover:text-ink active:text-ink active:bg-paper-inset rounded-ctrl transition duration-150"
                title="Duplicate"
                aria-label={`Duplicate ${entry.name}`}
              >
                <svg className="w-[15px] h-[15px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="9" width="11" height="11" rx="2" strokeWidth={1.8} />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M5 15V6a2 2 0 012-2h8" />
                </svg>
              </button>
              <button
                onClick={() => setConfirmDeleteId(entry.id)}
                className="w-8 self-stretch min-h-[44px] flex items-center justify-center text-ink-faint hover:text-danger active:text-danger active:bg-paper-inset rounded-ctrl transition duration-150"
                title="Delete"
                aria-label={`Delete ${entry.name}`}
              >
                <svg className="w-[15px] h-[15px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          )}
        </div>

        {/* The note runs the full width of the row, under the food it is about */}
        {noteOpen && (
          <div className="px-3.5 pb-3 -mt-1 animate-fade-in">
            {note !== null && <div className="text-xs text-ink-muted leading-snug break-words">{note}</div>}
            {photoPath !== null && renderPhoto(entry, photoPath, mealNumber, note !== null)}
          </div>
        )}
      </li>
    );
  };

  return (
    <div>
      {meals.length === 0 ? (
        <Card className="mt-3.5">
          <EmptyState
            icon={
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
              </svg>
            }
            title="No entries yet"
            subtitle="Start logging your meals below"
          />
        </Card>
      ) : (
        <div>
          {/* Selection mode entry point, out of the way at the top right */}
          {canSelect && !selecting && (
            <div className="flex justify-end -mb-3.5">
              <button
                onClick={startSelecting}
                className="relative z-10 min-h-[32px] px-1 text-xs font-medium text-ink-muted hover:text-ink active:text-ink transition duration-150"
              >
                Select
              </button>
            </div>
          )}

          {meals.map((meal) => {
            const isPinned = !selecting && pinned && meal.id === targetGroupId;
            return (
              <section key={meal.id}>
                <MealHeader
                  meal={meal}
                  isAutoTarget={!pinned && meal.id === targetGroupId}
                  isPinned={isPinned}
                  selecting={selecting}
                  onClick={() => (selecting ? toggleMealSelected(meal) : onPickMeal(meal.id))}
                  visibility={visibility}
                />
                <Card
                  className={`overflow-hidden transition-colors duration-200 ${isPinned ? '!border-ink/40' : ''}`}
                >
                  <ul className="divide-y divide-line-divider">{meal.entries.map((entry) => renderEntryRow(entry, meal.number))}</ul>
                </Card>
              </section>
            );
          })}

          {/* Selection footer */}
          {selecting && (
            <Card className="mt-3.5 p-2 pl-3 flex items-center gap-2 animate-toast-in">
              <Button size="sm" disabled={selectedIds.size === 0} onClick={() => setNameDialogOpen(true)}>
                Save as meal ({selectedIds.size})
              </Button>
              <Button size="sm" variant="text" onClick={exitSelecting}>
                Cancel
              </Button>
            </Card>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteId !== null}
        title="Delete this entry?"
        message="This will remove it from your log."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (confirmDeleteId) onDeleteEntry(confirmDeleteId);
          setConfirmDeleteId(null);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />

      <FoodPhotoViewer
        photo={viewing && viewingUrl ? { url: viewingUrl, created_at: viewing.created_at } : null}
        title={viewing?.title ?? ''}
        onClose={() => setViewing(null)}
        onRemove={
          onRemovePhoto && viewing
            ? () => {
                onRemovePhoto(viewing.path);
                setViewing(null);
              }
            : undefined
        }
      />

      <NameMealDialog
        open={nameDialogOpen}
        onSave={handleNameSave}
        onCancel={() => setNameDialogOpen(false)}
      />
    </div>
  );
}
