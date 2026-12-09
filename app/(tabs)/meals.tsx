/**
 * Meals Screen - Saved Meals (reusable food combos)
 * ABSTRACTION: Uses db.meals and db.food APIs, never calls Supabase directly
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { db, type FoodItemInput } from '@/lib/database';
import type { CookbookPdf } from '@/lib/db-cookbook-pdf';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { appToday } from '@/utils/date';
import { toast } from '@/lib/toast';
import { useAuth } from '@/contexts/AuthContext';
import MealBuilder from '@/components/meals/MealBuilder';
import PdfViewer from '@/components/cookbook/PdfViewer';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import type { FoodEntry, Meal } from '@/types';
import { useMacroVisibility } from '@/utils/use-macro-visibility';
import {
  carbsFatLine,
  ensureCarbsFat,
  groupCarbsFatLine,
  showsCarbsOrFat,
  CARBS_FAT_MISSED_MESSAGE,
} from '@/utils/macros';

type BuilderState = null | { mode: 'new' } | { mode: 'edit'; meal: Meal };

const MealsGlyph = (
  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
  </svg>
);

export default function MealsScreen() {
  const { signOut } = useAuth();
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
   * What adding a saved meal logs. For someone who sees carbs or
   * fat, a meal saved before the app tracked them gets those two worked out
   * first, in one request while the button reads "Adding". Calories and
   * protein are never touched and the saved meal itself is left as it is.
   * Everyone else, and any meal that already has them, makes no request.
   */
  const itemsToLog = async (meal: Meal): Promise<{ items: FoodItemInput[]; carbsFatMissed: boolean }> => {
    const items: FoodItemInput[] = meal.items.map(({ name, calories, protein, carbs, fat, description }) => ({
      name,
      calories,
      protein,
      carbs,
      fat,
      description,
    }));
    if (!showsCarbsOrFat(visibility)) return { items, carbsFatMissed: false };

    const { foods, complete } = await ensureCarbsFat(items);
    return { items: foods, carbsFatMissed: !complete };
  };

  const handleAdd = async (meal: Meal) => {
    if (addingMealId) return;

    setAddingMealId(meal.id);
    try {
      const date = appToday();
      const { items, carbsFatMissed } = await itemsToLog(meal);
      await db.food.addMany(date, items, meal.id);

      // Warm Track's cache so the entries are already there on tab switch
      const fresh = await db.food.getByDate(date);
      setCached<FoodEntry[]>(CACHE_KEYS.entries(date), fresh);

      if (carbsFatMissed) {
        toast.info(CARBS_FAT_MISSED_MESSAGE);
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
      {/* Frosted in-page header */}
      <div className="bg-paper-raised/80 backdrop-blur-md border-b border-line/70 px-4 md:px-6 lg:px-8 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <h1 className="text-base md:text-lg font-semibold tracking-tight text-ink">Meals</h1>
          <div className="flex items-center gap-1">
            <Button size="sm" onClick={() => setBuilder({ mode: 'new' })}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              New Meal
            </Button>
            <Link
              href="/settings"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
              aria-label="Settings"
            >
              <svg className="w-5 h-5 text-ink-soft" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </Link>
            <button
              onClick={() => signOut()}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
              aria-label="Sign out"
            >
              <svg className="w-5 h-5 text-ink-soft" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable list */}
      <div className="flex-1 overflow-y-auto p-3 md:p-4">
        <div className="max-w-3xl mx-auto space-y-3 pb-8">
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
              <div className="space-y-3">
                <div className="pt-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  From your coach
                </div>
                <button
                  onClick={() => setCookbookOpen(true)}
                  className="w-full text-left bg-paper-raised rounded-card border border-line shadow-card p-5 hover:bg-paper-inset active:bg-paper-deep transition duration-150 animate-fade-in"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-[0.25em] text-ink-muted">
                    Superhuman Lab
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-base font-semibold tracking-tight text-ink break-words">
                        {cookbook.title}
                      </div>
                      <div className="text-xs text-ink-muted mt-0.5 tabular-nums">
                        {cookbook.pageCount} page{cookbook.pageCount === 1 ? '' : 's'} · from your coach
                      </div>
                    </div>
                    <svg className="w-4 h-4 text-ink-faint flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                </button>
                {personalMeals.length > 0 && (
                  <div className="pt-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    My Meals
                  </div>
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
                  <Button onClick={() => setBuilder({ mode: 'new' })}>New Meal</Button>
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
              const mealCarbsFat = groupCarbsFatLine(meal.items, visibility);

              return (
                <Card key={meal.id} className="animate-fade-in overflow-hidden">
                  {/* Summary row (tap to expand) */}
                  <button
                    onClick={() => toggleExpanded(meal.id)}
                    className="w-full min-h-[44px] flex items-center justify-between gap-3 p-4 text-left hover:bg-paper-inset/50 active:bg-paper-inset transition-colors"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${meal.name}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold tracking-tight text-ink break-words">{meal.name}</div>
                      <div className="text-xs text-ink-muted tabular-nums mt-0.5">{summary}</div>
                      {mealCarbsFat && (
                        <div className="text-xs text-ink-muted tabular-nums mt-0.5">{mealCarbsFat}</div>
                      )}
                    </div>
                    <svg
                      className={`w-4 h-4 text-ink-muted flex-shrink-0 transition-transform duration-150 ease-spring ${isExpanded ? 'rotate-180' : ''}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Item list */}
                  {isExpanded && (
                    <div className="border-t border-line/60 divide-y divide-line/60 animate-fade-in">
                      {meal.items.map((item) => {
                        const itemNumbers = [
                          visibility.calories ? `${item.calories}c` : null,
                          visibility.protein ? `${item.protein}p` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        const itemCarbsFat = carbsFatLine(item, visibility);
                        return (
                          <div key={item.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-ink text-sm break-words">{item.name}</div>
                              {itemCarbsFat && (
                                <div className="mt-0.5 text-xs text-ink-muted tabular-nums">{itemCarbsFat}</div>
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

                  {/* Actions row */}
                  <div className="border-t border-line/60 px-3 py-2 flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => handleAdd(meal)}
                      disabled={addingMealId !== null}
                      className="min-w-[80px]"
                    >
                      {addedMealId === meal.id ? '✓ Added' : addingMealId === meal.id ? 'Adding...' : 'Add'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setBuilder({ mode: 'edit', meal })}>
                      Edit
                    </Button>
                    <div className="flex-1" />
                    <button
                      onClick={() => setConfirmDeleteId(meal.id)}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center text-ink-muted hover:text-danger hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
                      title="Delete"
                      aria-label={`Delete ${meal.name}`}
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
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
