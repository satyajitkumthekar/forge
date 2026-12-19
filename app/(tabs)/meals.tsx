/**
 * Meals Screen - Saved Meals (reusable food combos)
 * Opened from Track's Meals button as a full page (no tab bar) with a back
 * arrow. ABSTRACTION: Uses db.meals and db.food APIs, never calls Supabase
 * directly
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { db, type FoodItemInput } from '@/lib/database';
import type { CookbookPdf } from '@/lib/db-cookbook-pdf';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { appToday } from '@/utils/date';
import { toast } from '@/lib/toast';
import MealBuilder from '@/components/meals/MealBuilder';
import PdfViewer from '@/components/cookbook/PdfViewer';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import type { FoodEntry, Meal } from '@/types';
import { useMacroVisibility } from '@/utils/use-macro-visibility';
import { groupOptionalLine, optionalLine, optionalMissedMessage } from '@/utils/macros';
import { ensureOptional } from '@/utils/optional-estimate';

type BuilderState = null | { mode: 'new' } | { mode: 'edit'; meal: Meal };

const MealsGlyph = (
  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
  </svg>
);

/** Back to Track: the previous screen, or Track when Meals was opened directly */
function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

const PlusIcon = (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 5v14M5 12h14" />
  </svg>
);

export default function MealsScreen() {
  // Which of the four numbers staff let this person see
  const visibility = useMacroVisibility();
  const [meals, setMeals] = useState<Meal[]>([]);
  const [loading, setLoading] = useState(true);
  const [builder, setBuilder] = useState<BuilderState>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [addedMealId, setAddedMealId] = useState<string | null>(null);
  const [addingMealId, setAddingMealId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  // Bumped on tab focus so meals saved from Track show up on return
  const [focusVersion, setFocusVersion] = useState(0);
  // The cookbook PDF from their coach, if there is one; open = full screen
  const [cookbook, setCookbook] = useState<CookbookPdf | null>(null);
  const [cookbookChecked, setCookbookChecked] = useState(false);
  const [cookbookOpen, setCookbookOpen] = useState(false);
  // ?cookbook=open, from "Open it" on the new-cookbook card
  const params = useLocalSearchParams<{ cookbook?: string }>();

  // Monotonic sequence guard: bumping it invalidates any in-flight background
  // load, so stale revalidations can never overwrite newer data or mutations
  const loadSeqRef = React.useRef(0);

  // Revalidate on tab focus. The first focus fires on mount, which the load
  // effect already covers.
  const isFirstFocusRef = React.useRef(true);
  useFocusEffect(
    React.useCallback(() => {
      if (isFirstFocusRef.current) {
        isFirstFocusRef.current = false;
        return;
      }
      setFocusVersion((prev) => prev + 1);
    }, [])
  );

  // Load meals (Stale-While-Revalidate pattern, mirrors Track's loadData)
  useEffect(() => {
    let isMounted = true;

    const loadMeals = async () => {
      const seq = ++loadSeqRef.current;

      try {
        // PHASE 1: Load from cache - INSTANT
        const cachedMeals = getCached<Meal[]>(CACHE_KEYS.meals);
        const cachedCookbook = getCached<CookbookPdf>(CACHE_KEYS.cookbookPdf);
        if (isMounted) {
          if (cachedMeals !== null) setMeals(cachedMeals);
          if (cachedCookbook !== null) setCookbook(cachedCookbook);
          setLoading(cachedMeals === null);
        }

        // PHASE 2: Fetch fresh data (revalidate in background). The cookbook
        // is asked for on its own, so a hiccup there never holds up the meals.
        const [freshMeals, freshCookbook] = await Promise.all([
          db.meals.list(),
          db.cookbookPdfs.mine().catch((err) => {
            console.error('Error loading cookbook:', err);
            return undefined;
          }),
        ]);

        if (!isMounted) return;
        // Superseded by a mutation or a newer load — discard
        if (seq !== loadSeqRef.current) return;

        setCached(CACHE_KEYS.meals, freshMeals);
        setMeals(freshMeals);
        if (freshCookbook !== undefined) {
          setCached(CACHE_KEYS.cookbookPdf, freshCookbook);
          setCookbook(freshCookbook);
        }
        setCookbookChecked(true);
        setLoading(false);
      } catch (err: any) {
        if (isMounted) setCookbookChecked(true);
        if (err?.message === 'Not authenticated') {
          if (isMounted) setLoading(false);
          return;
        }
        console.error('Error loading meals:', err);
        if (isMounted) setLoading(false);
      }
    };

    loadMeals();

    return () => {
      isMounted = false;
    };
  }, [focusVersion]);

  // "Open it" on the new-cookbook card: open the PDF once it's known, then
  // drop the flag from the address so the next "Open it" works again
  useEffect(() => {
    if (params.cookbook !== 'open') return;
    if (cookbook) setCookbookOpen(true);
    else if (!cookbookChecked) return; // still finding out
    router.setParams({ cookbook: undefined });
  }, [params.cookbook, cookbook, cookbookChecked]);

  const loadCookbook = useCallback(() => {
    if (!cookbook) return Promise.reject(new Error('No cookbook'));
    return db.cookbookPdfs.download(cookbook.path);
  }, [cookbook]);

  // Their coach sees "Opened" from the first time it actually shows
  const handleCookbookOpened = useCallback(() => {
    if (!cookbook || cookbook.seenAt) return;
    const seen: CookbookPdf = { ...cookbook, seenAt: new Date().toISOString() };
    db.cookbookPdfs
      .markSeen()
      .then(() => {
        setCookbook((current) => (current && current.path === seen.path ? seen : current));
        setCached(CACHE_KEYS.cookbookPdf, seen);
      })
      .catch((err) => console.error('Error marking cookbook opened:', err));
  }, [cookbook]);

  const toggleExpanded = (mealId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(mealId)) {
        next.delete(mealId);
      } else {
        next.add(mealId);
      }
      return next;
    });
  };

  /**
   * What adding a saved meal logs. For someone who sees carbs, fat or
   * saturated fat, a meal saved before the app tracked one of them gets
   * what it lacks worked out first, in one request while the button reads
   * "Adding". Calories and protein are never touched and the saved meal
   * itself is left as it is. Everyone else, and any meal that already has
   * them, makes no request.
   */
  const itemsToLog = async (meal: Meal): Promise<{ items: FoodItemInput[]; optionalMissed: boolean }> => {
    const items: FoodItemInput[] = meal.items.map(({ name, calories, protein, carbs, fat, saturated_fat, description }) => ({
      name,
      calories,
      protein,
      carbs,
      fat,
      saturated_fat,
      description,
    }));
    const { foods, complete } = await ensureOptional(items, visibility);
    return { items: foods, optionalMissed: !complete };
  };

  const handleAdd = async (meal: Meal) => {
    if (addingMealId) return;

    setAddingMealId(meal.id);
    try {
      const date = appToday();
      const { items, optionalMissed } = await itemsToLog(meal);
      await db.food.addMany(date, items, meal.id);

      // Warm Track's cache so the entries are already there on tab switch
      const fresh = await db.food.getByDate(date);
      setCached<FoodEntry[]>(CACHE_KEYS.entries(date), fresh);

      if (optionalMissed) {
        toast.info(optionalMissedMessage(visibility));
      } else {
        toast.success(`${meal.name} added to today · ${meal.items.length} items`);
      }
      setAddedMealId(meal.id);
      setTimeout(() => {
        setAddedMealId((prev) => (prev === meal.id ? null : prev));
      }, 2000);
    } catch (err) {
      console.error('Error adding meal:', err);
      toast.error('Could not add meal. Please try again.');
    } finally {
      setAddingMealId(null);
    }
  };

  const handleDelete = async (mealId: string) => {
    // Invalidate any in-flight background load; this mutation owns the final state
    loadSeqRef.current++;

    const originalMeals = meals;
    const optimisticMeals = meals.filter((meal) => meal.id !== mealId);
    setMeals(optimisticMeals);
    setCached(CACHE_KEYS.meals, optimisticMeals);

    try {
      await db.meals.remove(mealId);
    } catch (err) {
      console.error('Error deleting meal:', err);
      setMeals(originalMeals);
      setCached(CACHE_KEYS.meals, originalMeals);
      toast.error('Could not delete meal. Please try again.');
    }
  };

  const handleSaved = (savedMeal: Meal) => {
    // Invalidate any in-flight background load; this mutation owns the final state
    loadSeqRef.current++;

    const isEdit = meals.some((meal) => meal.id === savedMeal.id);
    const nextMeals = isEdit
      ? meals.map((meal) => (meal.id === savedMeal.id ? savedMeal : meal))
      : [savedMeal, ...meals];

    setMeals(nextMeals);
    setCached(CACHE_KEYS.meals, nextMeals);
    setLoading(false);
    setBuilder(null);
  };

  // Full-screen takeover: builder replaces the list (same approach as loading states)
  if (builder) {
    return (
      <MealBuilder
        meal={builder.mode === 'edit' ? builder.meal : undefined}
        onSaved={handleSaved}
        onCancel={() => setBuilder(null)}
      />
    );
  }

  // Meals made from the old in-app cookbooks stay stored, out of the list
  const personalMeals = meals.filter((meal) => !meal.is_anchor);

  return (
    <div className="h-full flex flex-col bg-paper">
      {/* Header on the page: back to Track, the title, New meal, Settings */}
      <header className="px-4 md:px-6 lg:px-8">
        <div className="max-w-3xl mx-auto flex items-center h-[52px] pt-2">
          <button
            type="button"
            onClick={goBack}
            className="w-11 h-11 -ml-3 flex-shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150"
            aria-label="Back to Track"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <h1 className="flex-1 min-w-0 truncate text-[17px] md:text-xl font-semibold tracking-[-0.01em] text-ink">Meals</h1>
          <Button variant="text" onClick={() => setBuilder({ mode: 'new' })} className="px-2.5">
            {PlusIcon}
            New meal
          </Button>
          <Link
            href="/settings"
            className="w-11 h-11 -mr-3 flex-shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150"
            aria-label="Settings"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="3" strokeWidth={1.6} />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" />
            </svg>
          </Link>
        </div>
      </header>

      {/* Scrollable list */}
      <div className="flex-1 overflow-y-auto px-4 md:px-6 lg:px-8 pt-2 pb-8">
        <div className="max-w-3xl mx-auto space-y-3">
        {loading ? (
          <>
            {[0, 1, 2].map((i) => (
              <Card key={i} className="p-4">
                <Skeleton className="h-4 w-40 mb-2.5" />
                <Skeleton className="h-3 w-28" />
              </Card>
            ))}
          </>
        ) : (
          <>
            {/* The coach's cookbook PDF, above personal meals */}
            {cookbook && (
              <div>
                <h2 className="mx-0.5 mb-2 text-[13px] font-semibold text-ink">From your coach</h2>
                <button
                  onClick={() => setCookbookOpen(true)}
                  className="w-full text-left bg-paper-raised rounded-card border border-line px-4 py-3.5 hover:bg-paper-inset active:bg-paper-deep transition duration-150 animate-fade-in"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-ink-muted">Superhuman Lab</div>
                      <div className="mt-0.5 text-[15px] font-medium text-ink break-words">{cookbook.title}</div>
                      <div className="text-xs text-ink-muted mt-0.5 tabular-nums">
                        {cookbook.pageCount} page{cookbook.pageCount === 1 ? '' : 's'} · from your coach
                      </div>
                    </div>
                    <svg className="w-4 h-4 text-ink-muted flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 18l6-6-6-6" />
                    </svg>
                  </div>
                </button>
                {personalMeals.length > 0 && (
                  <h2 className="mx-0.5 mt-5 -mb-1 text-[13px] font-semibold text-ink">My meals</h2>
                )}
              </div>
            )}

            {personalMeals.length === 0 && !cookbook ? (
              <Card>
                <EmptyState
                  icon={MealsGlyph}
                  title="No meals yet"
                  subtitle="Save your go-to combos once, log them in one tap."
                />
                <div className="px-8 pb-8 -mt-2 flex justify-center">
                  <Button onClick={() => setBuilder({ mode: 'new' })}>New meal</Button>
                </div>
              </Card>
            ) : null}

            {personalMeals.map((meal) => {
              const totalCalories = meal.items.reduce((sum, item) => sum + item.calories, 0);
              const totalProtein = Math.round(meal.items.reduce((sum, item) => sum + item.protein, 0) * 10) / 10;
              const isExpanded = expandedIds.has(meal.id);
              const summary = [
                `${meal.items.length} items`,
                visibility.calories ? `${totalCalories} cal` : null,
                visibility.protein ? `${totalProtein}g pro` : null,
              ]
                .filter(Boolean)
                .join(' · ');
              // Only when every item has the numbers; a partial total would
              // read as the whole meal
              const mealOptional = groupOptionalLine(meal.items, visibility);

              return (
                <Card key={meal.id} className="animate-fade-in overflow-hidden">
                  {/* Summary row (tap to expand) */}
                  <button
                    onClick={() => toggleExpanded(meal.id)}
                    className="w-full min-h-[44px] flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-paper-inset/50 active:bg-paper-inset transition-colors"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${meal.name}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-medium text-ink break-words">{meal.name}</div>
                      <div className="text-xs text-ink-muted tabular-nums mt-0.5">{summary}</div>
                      {mealOptional && (
                        <div className="text-xs text-ink-muted tabular-nums mt-0.5">{mealOptional}</div>
                      )}
                    </div>
                    <svg
                      className={`w-4 h-4 text-ink-muted flex-shrink-0 transition-transform duration-150 ease-spring ${isExpanded ? 'rotate-180' : ''}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M6 9l6 6 6-6" />
                    </svg>
                  </button>

                  {/* Item list */}
                  {isExpanded && (
                    <div className="border-t border-line-divider divide-y divide-line-divider animate-fade-in">
                      {meal.items.map((item) => {
                        const itemNumbers = [
                          visibility.calories ? `${item.calories}c` : null,
                          visibility.protein ? `${item.protein}p` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        const itemOptional = optionalLine(item, visibility);
                        return (
                          <div key={item.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="text-sm text-ink break-words">{item.name}</div>
                              {itemOptional && (
                                <div className="mt-0.5 text-xs text-ink-muted tabular-nums">{itemOptional}</div>
                              )}
                            </div>
                            {itemNumbers && (
                              <span className="text-xs text-ink-muted tabular-nums whitespace-nowrap">
                                {itemNumbers}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Actions row: plain words, the delete icon drawn faint */}
                  <div className="border-t border-line-divider pl-4 pr-1 flex items-center gap-4">
                    <Button
                      variant="text"
                      onClick={() => handleAdd(meal)}
                      disabled={addingMealId !== null}
                      aria-label={addedMealId === meal.id ? `${meal.name} added to today` : `Add ${meal.name} to today`}
                      // Holds its width so Edit doesn't shift as the words change
                      className="!min-w-[108px] !justify-start"
                    >
                      {addedMealId === meal.id ? (
                        <>
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M5 13l4 4L19 7" />
                          </svg>
                          Added
                        </>
                      ) : addingMealId === meal.id ? (
                        'Adding…'
                      ) : (
                        <>
                          {PlusIcon}
                          Add to today
                        </>
                      )}
                    </Button>
                    <Button
                      variant="text"
                      onClick={() => setBuilder({ mode: 'edit', meal })}
                      aria-label={`Edit ${meal.name}`}
                      className="text-ink-soft"
                    >
                      Edit
                    </Button>
                    <div className="flex-1" />
                    <button
                      onClick={() => setConfirmDeleteId(meal.id)}
                      className="w-11 h-11 flex items-center justify-center text-ink-faint hover:text-danger active:text-danger active:bg-paper-inset rounded-ctrl transition duration-150"
                      title="Delete"
                      aria-label={`Delete ${meal.name}`}
                    >
                      <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3" />
                      </svg>
                    </button>
                  </div>
                </Card>
              );
            })}
          </>
        )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteId !== null}
        title="Delete this meal?"
        message="Past logs keep their items. Only the saved meal is removed."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (confirmDeleteId) handleDelete(confirmDeleteId);
          setConfirmDeleteId(null);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />

      {cookbookOpen && cookbook && (
        <PdfViewer
          title={cookbook.title}
          load={loadCookbook}
          backLabel="Back to meals"
          onOpened={handleCookbookOpened}
          onClose={() => setCookbookOpen(false)}
        />
      )}
    </div>
  );
}
