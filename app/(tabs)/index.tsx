/**
 * Track Screen - Main Food Logging Interface
 * ABSTRACTION: Uses db.* and cache.* APIs, never calls Supabase directly
 */

import React, { useState, useEffect, useMemo } from 'react';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { db, type FoodItemInput } from '@/lib/database';
import { getCached, setCached, invalidate, CACHE_KEYS } from '@/lib/enhanced-cache';
import { cache as rawCache } from '@/lib/cache';
import { toast } from '@/lib/toast';
import { queueOperation, processQueue, checkOnlineStatus } from '@/utils/offline-queue';
import { getFrequentItems } from '@/utils/frequent-items';
import { groupIntoMeals, resolveTargetMeal, type MealPin } from '@/utils/meal-groups';
import { useMacroVisibility, refreshMacroVisibility } from '@/utils/use-macro-visibility';
import { ensureCarbsFat, hasCarbsFat, showsCarbsOrFat, CARBS_FAT_MISSED_MESSAGE } from '@/utils/macros';
import { withLookup, type AnalysisProgress, type FoodDraft } from '@/utils/plate';
import type { WorkingState } from '@/components/WorkingBlock';
import { useMealPhotosEnabled, refreshMealPhotosEnabled } from '@/utils/use-meal-photos-enabled';
import ChatInput from '@/components/ChatInput';
import MacroTable from '@/components/MacroTable';
import Totals, { CarbsFatTotals } from '@/components/Totals';
import FrequentItems from '@/components/FrequentItems';
import CalendarSheet from '@/components/CalendarSheet';
import FeatureAnnouncement from '@/components/FeatureAnnouncement';
import NamePrompt from '@/components/NamePrompt';
import CookbookReveal from '@/components/cookbook/CookbookReveal';
import WeightButton from '@/components/weight/WeightButton';
import WeightSheet from '@/components/weight/WeightSheet';
import { useWeighIns } from '@/components/weight/useWeighIns';
import { appToday, todayLocal, addDaysYMD, maxNavigableDate, parseYMD } from '@/utils/date';
import Card from '@/components/ui/Card';
import { Skeleton, SkeletonRow, SkeletonDonut } from '@/components/ui/Skeleton';
import type { FoodEntry, UserSettings, FrequentItem, Meal, MealPhoto } from '@/types';
import type { CookbookPdf } from '@/lib/db-cookbook-pdf';
import { compressImage } from '@/utils/image';

// Note: CACHE_KEYS now imported from enhanced-cache for consistency

// Meal photo signed URLs last an hour; cache them for less
const MEAL_PHOTO_CACHE_TTL = 50 * 60 * 1000;

/** How long "Adding it up" stays on screen at least, so it can be read */
const ADDING_STEP_MIN_MS = 450;

/** Replaces the macro rings when the coach has hidden both calories and protein */
function DayCountSummary({ meals, items, isToday }: { meals: number; items: number; isToday: boolean }) {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return (
    <div className="min-h-[60px] flex items-center justify-center text-center">
      {items === 0 ? (
        <span className="text-sm text-ink-muted">Nothing logged yet</span>
      ) : (
        <span className="text-sm font-semibold text-ink tabular-nums">
          {plural(meals, 'meal')} · {plural(items, 'item')}
          {isToday && <span className="font-medium text-ink-muted"> today</span>}
        </span>
      )}
    </div>
  );
}

/** The date row's title: Today, Yesterday or Tomorrow, else the weekday */
function dayTitle(date: string): string {
  const today = appToday();
  if (date === today) return 'Today';
  if (date === addDaysYMD(today, -1)) return 'Yesterday';
  if (date === addDaysYMD(today, 1)) return 'Tomorrow';
  return parseYMD(date).toLocaleDateString('en-GB', { weekday: 'long' });
}

/** The line under it: "Thu 10 Dec", with the year when it isn't this year's */
function daySubtitle(date: string): string {
  const day = parseYMD(date);
  const thisYear = day.getFullYear() === parseYMD(appToday()).getFullYear();
  return day.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
}

export default function TrackScreen() {
  const router = useRouter();
  const [currentDate, setCurrentDate] = useState(appToday());
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [announceOpen, setAnnounceOpen] = useState(false);
  // Required one-time name capture for accounts that predate full names
  const [namePromptOpen, setNamePromptOpen] = useState(false);
  // One-time My Meals announcement: check once per session, after the first
  // successful load so it never fights the skeletons
  const announceCheckedRef = React.useRef(false);
  // Cookbook reveal: the client's cookbook PDF while they haven't opened it.
  // Opening it is DB-backed (seen_at, which their coach sees); "Later" is
  // remembered on this device for this file, so a replacement shows again.
  const [revealPdf, setRevealPdf] = useState<CookbookPdf | null>(null);
  const [entries, setEntries] = useState<FoodEntry[]>([]);
  // Items sent from the chat box that the AI is still analyzing. Shown as
  // loading rows in their meal, kept out of entries so totals and the cache
  // only ever hold saved food.
  const [pendingEntries, setPendingEntries] = useState<FoodEntry[]>([]);
  // The day's meal photos by meal id (display only, for the coach)
  const [mealPhotos, setMealPhotos] = useState<Record<string, MealPhoto>>({});
  const [uploadingPhotoIds, setUploadingPhotoIds] = useState<Set<string>>(new Set());
  const [settings, setSettings] = useState<UserSettings>({
    id: '',
    user_id: '',
    target_calories: 2000,
    maintenance_calories: 2000,
    target_protein: 150,
    created_at: '',
    updated_at: '',
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [frequentItems, setFrequentItems] = useState<FrequentItem[]>([]);
  // Whether the food list has scrolled, for the hairline at its top edge
  const [listScrolled, setListScrolled] = useState(false);
  const [meals, setMeals] = useState<Meal[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  // Bumped on tab focus so returning to Track revalidates via the SWR path
  const [focusVersion, setFocusVersion] = useState(0);
  // Coach reminder loaded for future use
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [coachReminder, setCoachReminder] = useState<string | null>(null);

  // Weigh-ins for the button in the top row and its sheet
  const weight = useWeighIns(focusVersion);
  const [weightOpen, setWeightOpen] = useState(false);

  // Meal segments: where the next log lands. null = auto (60-minute rule),
  // 'new' = force a new meal, otherwise a pinned earlier meal's group id.
  // Session-only on purpose: it resets on date change and app reopen.
  const [mealPin, setMealPin] = useState<MealPin>(null);
  // The analyser's live working for each log still in flight, by its
  // loading row: what was sent, and each food as it is found
  const [working, setWorking] = useState<Record<string, WorkingState>>({});
  // The rows that landed together from the last analysed log, in order, so
  // they come in one after another instead of all at once
  const [landed, setLanded] = useState<string[]>([]);
  // Staff choose which of the four numbers this person sees: calories and
  // protein (with their status colours) by default, carbs and fat when on
  const visibility = useMacroVisibility();
  const showsRings = visibility.calories || visibility.protein;
  const wantsCarbsFat = showsCarbsOrFat(visibility);
  // Staff switch meal photos on per client; off hides the feature entirely
  const photosEnabled = useMealPhotosEnabled();
  // Ticks each minute so the auto target rolls to "Starting Meal N" once
  // an hour passes without a log, even if nothing else re-renders
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    setMealPin(null);
  }, [currentDate]);
  // Analysis runs in the background, so its result lands in a closure from
  // an older render: these refs give it the live list, date and loading rows
  const entriesRef = React.useRef(entries);
  entriesRef.current = entries;
  const currentDateRef = React.useRef(currentDate);
  currentDateRef.current = currentDate;
  const pendingRef = React.useRef(pendingEntries);
  pendingRef.current = pendingEntries;

  const displayEntries = useMemo(
    () => [...entries, ...pendingEntries.filter((p) => p.entry_date === currentDate)],
    [entries, pendingEntries, currentDate]
  );
  const pendingIds = useMemo(() => new Set(pendingEntries.map((p) => p.id)), [pendingEntries]);
  // Loading rows count toward meals, so a second item typed while the first
  // is analyzing joins the same meal instead of starting another
  const mealGroups = useMemo(() => groupIntoMeals(displayEntries), [displayEntries]);
  const mealTarget = useMemo(
    () => resolveTargetMeal(mealGroups, mealPin, clock),
    [mealGroups, mealPin, clock]
  );
  // A pinned meal that got deleted down to empty drops back to auto
  useEffect(() => {
    if (mealPin && mealPin !== 'new' && !mealGroups.some((m) => m.id === mealPin)) {
      setMealPin(null);
    }
  }, [mealPin, mealGroups]);

  // Tapping "Add to this meal" pins it, confirms in plain words and opens
  // the keyboard right away. Focus runs inside the tap so iOS allows it.
  const chatInputRef = React.useRef<HTMLTextAreaElement>(null);
  const handlePickMeal = (groupId: string) => {
    if (mealPin === groupId) {
      setMealPin(null);
      return;
    }
    const meal = mealGroups.find((m) => m.id === groupId);
    setMealPin(groupId);
    if (meal) toast.success(`Got it. Your next item will be added to Meal ${meal.number}.`);
    chatInputRef.current?.focus();
  };

  // Resolved fresh at log time (not from the memo) so "auto" uses the real
  // current time. Once a forced new meal has its first item, auto continues it.
  const takeMealTarget = () => {
    const target = resolveTargetMeal(mealGroups, mealPin);
    if (mealPin === 'new') setMealPin(null);
    return { mealGroupId: target.groupId, createdAt: new Date().toISOString() };
  };

  // Monotonic sequence guard: bumping it invalidates any in-flight background
  // load, so stale revalidations can never overwrite newer data or mutations
  const loadSeqRef = React.useRef(0);

  // Silent timezone capture: sync the device timezone to user_settings once
  // per session so the admin panel can show log times in the client's clock
  const tzSyncedRef = React.useRef(false);

  // Revalidate on tab focus (e.g. after adding a meal in the Meals tab).
  // The first focus fires on mount, which the load effects already cover.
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

  // Process offline queue on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      processQueue();
    }, 1000);

    return () => clearTimeout(timer);
  }, []);

  // One popup per app-open, max. Priority: name capture (required, once
  // ever), then the My Meals announcement (once ever), then a cookbook PDF
  // from their coach that they haven't opened yet. The name, announcement and
  // "Later" flags are stored OUTSIDE the ft:-prefixed cache namespace on
  // purpose: sign-out wipes that namespace, and they must never replay.
  useEffect(() => {
    if (loading || announceCheckedRef.current) return;
    if (!settings.user_id) return; // wait for real settings (has the user id)
    announceCheckedRef.current = true;

    (async () => {
      // Name first: accounts that predate full names must give one before
      // anything else. The raw-cache flag skips the profile read once known.
      try {
        if (!rawCache.get<boolean>(`named:${settings.user_id}`)) {
          const fullName = await db.access.getFullName();
          if (!fullName) {
            setNamePromptOpen(true);
            return;
          }
          rawCache.set(`named:${settings.user_id}`, true);
        }
      } catch {
        // Never block tracking on the name check
      }

      if (!rawCache.get<boolean>(`announce:meals:${settings.user_id}`)) {
        setAnnounceOpen(true);
        return;
      }
      db.cookbookPdfs
        .mine()
        .then((pdf) => {
          // Meals then has it at once if they tap "Open it"
          setCached(CACHE_KEYS.cookbookPdf, pdf);
          if (pdf && !pdf.seenAt && !rawCache.get<boolean>(`cookbook:later:${pdf.path}`)) setRevealPdf(pdf);
        })
        .catch(() => {
          // The card is a nicety: never let it interfere with tracking
        });
    })();
  }, [loading, settings.user_id]);

  // Saving the name ends the prompt forever
  const handleNameSave = async (name: string) => {
    await db.access.setFullName(name); // throws back into NamePrompt on failure
    if (settings.user_id) {
      rawCache.set(`named:${settings.user_id}`, true);
    }
    setNamePromptOpen(false);
  };

  const dismissAnnouncement = () => {
    if (settings.user_id) {
      rawCache.set(`announce:meals:${settings.user_id}`, true);
    }
    setAnnounceOpen(false);
  };

  // Either action ends the card for this file on this device. "Open it" goes
  // to Meals, which opens the PDF and stamps it opened (their coach sees
  // that). A replacement PDF is a new file, so it gets its own card.
  const closeReveal = (openIt: boolean) => {
    const pdf = revealPdf;
    if (!pdf) return;
    setRevealPdf(null);
    rawCache.set(`cookbook:later:${pdf.path}`, true);
    if (openIt) {
      router.push({ pathname: '/meals', params: { cookbook: 'open' } });
    }
  };

  // Load frequent items (and saved meals for meal chips) when data changes
  useEffect(() => {
    const loadFrequentItems = async () => {
      try {
        const endDate = todayLocal();
        const startDate = addDaysYMD(endDate, -7);

        // Meals: cache-first so chips resolve instantly, then revalidate
        const cachedMeals = getCached<Meal[]>(CACHE_KEYS.meals);
        if (cachedMeals !== null) {
          setMeals(cachedMeals);
        }

        // Use database abstraction
        const [allData, freshMeals] = await Promise.all([
          db.food.getRange(startDate, endDate),
          db.meals.list(),
        ]);

        setCached(CACHE_KEYS.meals, freshMeals);
        setMeals(freshMeals);

        // Group entries by date for frequent items algorithm
        const groupedData: Record<string, FoodEntry[]> = {};
        for (const entry of allData) {
          if (!groupedData[entry.entry_date]) {
            groupedData[entry.entry_date] = [];
          }
          groupedData[entry.entry_date].push(entry);
        }

        const frequent = getFrequentItems(groupedData, freshMeals);
        setFrequentItems(frequent);
      } catch (err) {
        console.error('Error loading frequent items:', err);
      }
    };

    loadFrequentItems();
  }, [dataVersion, focusVersion]);

  // Load entries and settings (Stale-While-Revalidate pattern with L1/L2 cache)
  useEffect(() => {
    let isMounted = true;

    const loadData = async () => {
      const seq = ++loadSeqRef.current;
      // Re-check on every load/tab focus so a coach's change lands quickly
      refreshMacroVisibility();
      refreshMealPhotosEnabled();

      try {
        setError('');

        // PHASE 1: Load from cache (L1 memory or L2 MMKV) - INSTANT
        const cacheKey = CACHE_KEYS.entries(currentDate);
        const cachedEntries = getCached<FoodEntry[]>(cacheKey);
        const cachedSettings = getCached<UserSettings>(CACHE_KEYS.settings);

        if (isMounted) {
          // Never leave the previous date's entries showing while an uncached
          // date loads — clear so totals/list don't flash stale data
          setEntries(cachedEntries ?? []);
          if (cachedSettings !== null) {
            setSettings(cachedSettings);
          }
          setLoading(cachedEntries === null);
        }

        // PHASE 2: Fetch fresh data from database (revalidate in background)
        const [freshEntries, freshSettings, reminder] = await Promise.all([
          db.food.getByDate(currentDate),
          db.settings.get(),
          db.access.getReminder(),
        ]);

        if (!isMounted) return;

        // Superseded by a mutation or a newer load — discard, the newer
        // operation is responsible for the final state
        if (seq !== loadSeqRef.current) return;

        // Update cache (writes to both L1 and L2)
        setCached(cacheKey, freshEntries);
        setCached(CACHE_KEYS.settings, freshSettings);

        // Update UI silently (data already showing if cached)
        setEntries(freshEntries);
        setSettings(freshSettings);
        setCoachReminder(reminder);
        setLoading(false);

        // Fire-and-forget timezone sync (once per session, only on change)
        if (!tzSyncedRef.current) {
          tzSyncedRef.current = true;
          try {
            const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
            if (deviceTz && freshSettings.timezone !== deviceTz) {
              db.settings.update({ timezone: deviceTz }).catch(() => {});
            }
          } catch {
            // Intl unavailable — skip silently
          }
        }

      } catch (err: any) {
        // Handle authentication errors silently (user will be redirected)
        if (err?.message === 'Not authenticated') {
          if (isMounted) {
            setLoading(false);
          }
          return;
        }

        console.error('Error loading data:', err);
        if (isMounted) {
          setError('Failed to load data. Showing cached data.');
          setLoading(false);
        }
      }
    };

    loadData();

    return () => {
      isMounted = false;
    };
  }, [currentDate, focusVersion]);

  // Send in the chat box: stamp the meal and time now (what the user saw
  // when they hit Send) and show a loading row until the numbers come back
  const handleAnalyzeStart = (label: string, sent?: { typed: string; photo: boolean }) => {
    const { mealGroupId, createdAt } = takeMealTarget();
    const id = `pending_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
    const pending: FoodEntry = {
      id,
      name: label,
      calories: 0,
      protein: 0,
      entry_date: currentDate,
      created_at: createdAt,
      user_id: settings.user_id,
      meal_group_id: mealGroupId,
    };
    pendingRef.current = [...pendingRef.current, pending];
    setPendingEntries(pendingRef.current);
    // A log on its way to the analyser shows its working in the list. A
    // shortcut waiting on carbs and fat has none: it keeps the plain
    // loading row.
    if (sent) {
      setWorking((prev) => ({ ...prev, [id]: { ...sent, foods: [], lookups: [], stage: 'reading' } }));
    }
    return id;
  };

  // Progress for a log that is still in flight: the server has read it and
  // put it to the AI, a web lookup started or finished, or the AI has just
  // found a food
  const handleAnalyzeProgress = (pendingId: string, step: AnalysisProgress) => {
    setWorking((prev) => {
      const state = prev[pendingId];
      if (!state) return prev;
      const foods =
        step.type === 'food'
          ? [...state.foods, { name: step.name, portion: step.portion, assumed: step.assumed }]
          : state.foods;
      const lookups =
        step.type === 'lookup'
          ? withLookup(state.lookups, { id: step.id, kind: step.kind, text: step.text, done: step.done })
          : state.lookups;
      return { ...prev, [pendingId]: { ...state, foods, lookups, stage: 'portions' } };
    });
  };

  const removePending = (pendingId: string) => {
    pendingRef.current = pendingRef.current.filter((p) => p.id !== pendingId);
    setPendingEntries(pendingRef.current);
    setWorking((prev) => {
      if (!(pendingId in prev)) return prev;
      const { [pendingId]: _gone, ...rest } = prev;
      return rest;
    });
  };

  // Writes a day's entries to the cache, and to the screen when it's the day showing
  const commitEntries = (date: string, next: FoodEntry[]) => {
    setCached(CACHE_KEYS.entries(date), next);
    if (date !== currentDateRef.current) return;
    entriesRef.current = next;
    setEntries(next);
  };

  // Resolves true when the entry was saved (or queued offline), false when
  // it was dropped, so callers only confirm what really happened
  const handleFoodLogged = async (
    foodData: Omit<FoodEntry, 'id' | 'entry_date' | 'created_at' | 'user_id'>,
    pendingId?: string
  ): Promise<boolean> => {
    // Invalidate any in-flight background load; this mutation owns the final state
    loadSeqRef.current++;

    // From the chat box, the meal, time and day were fixed at Send; quick adds
    // and duplicates resolve them now. Either way the optimistic row, the
    // offline queue and the insert all agree on where this entry belongs.
    const pending = pendingId ? pendingRef.current.find((p) => p.id === pendingId) : undefined;
    if (pendingId) removePending(pendingId);
    const date = pending?.entry_date ?? currentDate;
    const { mealGroupId, createdAt } = pending
      ? { mealGroupId: pending.meal_group_id ?? null, createdAt: pending.created_at }
      : takeMealTarget();
    foodData = { ...foodData, meal_group_id: mealGroupId };
    const insertData = { ...foodData, created_at: createdAt };

    // Other items may be saving at the same time, so every step reads the
    // current list and swaps only this row (never restores a snapshot)
    const listFor = () =>
      date === currentDateRef.current ? entriesRef.current : getCached<FoodEntry[]>(CACHE_KEYS.entries(date)) ?? [];

    try {
      // Optimistic update with temp ID
      const tempId = `temp_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
      const newEntry: FoodEntry = {
        ...foodData,
        id: tempId,
        entry_date: date,
        created_at: createdAt,
        user_id: settings.user_id,
      };

      // Update UI immediately
      commitEntries(date, [...listFor(), newEntry]);

      // Check if online
      const isOnline = checkOnlineStatus();

      if (!isOnline) {
        await queueOperation({
          type: 'add_entry',
          date,
          data: insertData,
        });
        setError('Offline: Entry saved and will sync when online.');
        setTimeout(() => setError(''), 3000);
        return true;
      }

      try {
        // Make API call using abstraction; swap the temp row for the saved one
        const saved = await db.food.add(date, insertData);
        // A reload that landed mid-save may have dropped the temp row (or
        // already picked up the saved one)
        const list = listFor();
        commitEntries(
          date,
          list.some((entry) => entry.id === tempId)
            ? list.map((entry) => (entry.id === tempId ? saved : entry))
            : list.some((entry) => entry.id === saved.id)
              ? list
              : [...list, saved]
        );
        setDataVersion((prev) => prev + 1);
        return true;

      } catch (err) {
        console.error('Error adding entry:', err);

        if (!checkOnlineStatus()) {
          await queueOperation({
            type: 'add_entry',
            date,
            data: insertData,
          });
          setError('Connection lost: Entry saved and will sync when online.');
          return true;
        }
        setError('Failed to add entry. Please try again.');
        commitEntries(date, listFor().filter((entry) => entry.id !== tempId));
        return false;
      }
    } catch (err) {
      // Catch any unexpected errors
      console.error('Unexpected error in handleFoodLogged:', err);
      return false;
    }
  };

  // Food the analyser has worked out, from the chat box: every food is its
  // own row, all in the meal that was picked at Send, saved in one go so a
  // plate is logged complete or not at all. The working stays on screen,
  // showing "Adding it up", until the rows are really saved; then they take
  // its place. Nothing is kept to save later: if the save fails, this
  // resolves false and the chat box hands the text back.
  const handleAnalysedLogged = async (foods: FoodDraft[], pendingId?: string): Promise<boolean> => {
    // Invalidate any in-flight background load; this mutation owns the final state
    loadSeqRef.current++;

    const pending = pendingId ? pendingRef.current.find((p) => p.id === pendingId) : undefined;
    const date = pending?.entry_date ?? currentDate;
    const { mealGroupId, createdAt } = pending
      ? { mealGroupId: pending.meal_group_id ?? null, createdAt: pending.created_at }
      : takeMealTarget();
    const listFor = () =>
      date === currentDateRef.current ? entriesRef.current : getCached<FoodEntry[]>(CACHE_KEYS.entries(date)) ?? [];

    if (pendingId) {
      setWorking((prev) => {
        const state = prev[pendingId];
        return state ? { ...prev, [pendingId]: { ...state, stage: 'adding' } } : prev;
      });
    }
    const addingSince = Date.now();

    try {
      const saved = await db.food.addPlate(date, foods, { mealGroupId, createdAt });
      // Long enough for the last step to be read. The save itself usually
      // takes most of it, so this rarely adds anything.
      const left = ADDING_STEP_MIN_MS - (Date.now() - addingSince);
      if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));

      // A background load may have started during the save; from here this
      // mutation owns the final state again
      loadSeqRef.current++;
      if (pendingId) removePending(pendingId);
      const savedIds = new Set(saved.map((entry) => entry.id));
      commitEntries(date, [...listFor().filter((entry) => !savedIds.has(entry.id)), ...saved]);
      setLanded(saved.map((entry) => entry.id));
      setDataVersion((prev) => prev + 1);
      return true;
    } catch (err) {
      console.error('Error adding analysed food:', err);
      if (pendingId) removePending(pendingId);
      return false;
    }
  };

  // What the chat box hands over once the analyser answers
  const handleFoodsLogged = async (foods: FoodDraft[], pendingId?: string): Promise<boolean> => {
    if (foods.length === 0) {
      if (pendingId) removePending(pendingId);
      return false;
    }
    // The original analyser (one total, no breakdown) logs the way it always has
    if (!foods.some((food) => food.analysis)) return handleFoodLogged(foods[0], pendingId);
    return handleAnalysedLogged(foods, pendingId);
  };

  // Shortcuts (Quick Add, Duplicate) copy a food's numbers instead of asking
  // the AI. For someone who sees carbs or fat, a copy that lacks them gets
  // just those two worked out first, behind the same loading row a typed
  // food shows; calories and protein stay exactly as they were. Everyone
  // else, and any food that already has both, logs instantly with no request.
  const logShortcut = async (foodData: Omit<FoodEntry, 'id' | 'entry_date' | 'created_at' | 'user_id'>) => {
    if (!wantsCarbsFat || hasCarbsFat(foodData) || !checkOnlineStatus()) {
      await handleFoodLogged(foodData);
      return;
    }

    const pendingId = handleAnalyzeStart(foodData.name);
    const { foods, complete } = await ensureCarbsFat([foodData]);
    const logged = await handleFoodLogged(foods[0], pendingId);
    // Logging is never blocked by an optional number: say so plainly instead
    if (logged && !complete) toast.info(CARBS_FAT_MISSED_MESSAGE);
  };

  // Meal photos load alongside the day. Cached under the signed URLs' 1-hour
  // life so thumbnails show instantly on return without going stale.
  useEffect(() => {
    if (!photosEnabled) {
      setMealPhotos({});
      return;
    }
    let cancelled = false;
    const cacheKey = CACHE_KEYS.mealPhotos(currentDate);
    const toMap = (list: MealPhoto[]) => Object.fromEntries(list.map((photo) => [photo.meal_group_id, photo]));
    setMealPhotos(toMap(getCached<MealPhoto[]>(cacheKey) ?? []));

    db.mealPhotos
      .listForDate(currentDate)
      .then((list) => {
        setCached(cacheKey, list, MEAL_PHOTO_CACHE_TTL);
        if (!cancelled) setMealPhotos(toMap(list));
      })
      .catch((err) => console.error('Error loading meal photos:', err));

    return () => {
      cancelled = true;
    };
  }, [currentDate, focusVersion, photosEnabled]);

  const setUploadingPhoto = (mealGroupId: string, uploading: boolean) =>
    setUploadingPhotoIds((prev) => {
      const next = new Set(prev);
      if (uploading) next.add(mealGroupId);
      else next.delete(mealGroupId);
      return next;
    });

  const handleAddPhoto = async (mealGroupId: string, file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Please pick a photo.');
      return;
    }
    const date = currentDate;
    setUploadingPhoto(mealGroupId, true);
    try {
      const photo = await db.mealPhotos.upload(mealGroupId, date, await compressImage(file));
      invalidate(CACHE_KEYS.mealPhotos(date));
      if (date === currentDateRef.current) {
        setMealPhotos((prev) => ({ ...prev, [mealGroupId]: photo }));
      }
      toast.success('Photo added. Your coach can see it for 7 days.');
    } catch (err) {
      console.error('Error adding meal photo:', err);
      toast.error('Could not add the photo. Please try again.');
    } finally {
      setUploadingPhoto(mealGroupId, false);
    }
  };

  const handleRemovePhoto = async (mealGroupId: string) => {
    const photo = mealPhotos[mealGroupId];
    if (!photo) return;
    // Optimistic: gone right away, back if the delete fails
    setMealPhotos(({ [mealGroupId]: _removed, ...rest }) => rest);
    try {
      await db.mealPhotos.remove(photo);
      invalidate(CACHE_KEYS.mealPhotos(photo.entry_date));
    } catch (err) {
      console.error('Error removing meal photo:', err);
      toast.error('Could not remove the photo. Please try again.');
      if (photo.entry_date === currentDateRef.current) {
        setMealPhotos((prev) => ({ ...prev, [mealGroupId]: photo }));
      }
    }
  };

  const handleMealAdd = async (meal: Meal) => {
    // Invalidate any in-flight background load; this mutation owns the final state
    loadSeqRef.current++;

    // Fixed at the tap: the day and the meal segment this lands in. Every
    // step below reads the live list for that day, so a wait (or the user
    // moving to another day meanwhile) can never drop or misplace rows.
    const date = currentDate;
    const { mealGroupId, createdAt } = takeMealTarget();
    const cacheKey = CACHE_KEYS.entries(date);
    const listFor = () =>
      date === currentDateRef.current ? entriesRef.current : getCached<FoodEntry[]>(cacheKey) ?? [];

    let items: FoodItemInput[] = meal.items.map(({ name, calories, protein, carbs, fat, description }) => ({
      name,
      calories,
      protein,
      carbs,
      fat,
      description,
    }));
    let carbsFatMissed = false;

    // For someone who sees carbs or fat, a meal saved before the app tracked
    // them gets those two worked out first: one request for the whole meal,
    // behind loading rows. Calories and protein are never touched, and the
    // saved meal itself is left as it is.
    if (wantsCarbsFat && !items.every(hasCarbsFat) && checkOnlineStatus()) {
      const stamp = Date.now();
      const loadingRows: FoodEntry[] = items.map((item, i) => ({
        id: `pending_${stamp}_${i}_${Math.random().toString(36).substring(2, 11)}`,
        name: item.name,
        calories: 0,
        protein: 0,
        entry_date: date,
        created_at: createdAt,
        user_id: settings.user_id,
        meal_group_id: mealGroupId,
      }));
      const loadingIds = new Set(loadingRows.map((row) => row.id));
      pendingRef.current = [...pendingRef.current, ...loadingRows];
      setPendingEntries(pendingRef.current);

      const estimate = await ensureCarbsFat(items);
      items = estimate.foods;
      carbsFatMissed = !estimate.complete;

      pendingRef.current = pendingRef.current.filter((row) => !loadingIds.has(row.id));
      setPendingEntries(pendingRef.current);
      // A background load may have started during the wait; from here this
      // mutation owns the final state again
      loadSeqRef.current++;
    }

    try {
      // Optimistic update: append ALL of the meal's items as temp entries
      const now = Date.now();
      const tempEntries: FoodEntry[] = items.map((item, i) => ({
        id: `temp_${now}_${i}_${Math.random().toString(36).substring(2, 11)}`,
        entry_date: date,
        name: item.name,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs ?? null,
        fat: item.fat ?? null,
        description: item.description ?? undefined,
        created_at: createdAt,
        user_id: settings.user_id,
        meal_id: meal.id,
        meal_group_id: mealGroupId,
      }));
      const tempIds = new Set(tempEntries.map((entry) => entry.id));

      // Update UI immediately
      commitEntries(date, [...listFor(), ...tempEntries]);

      // Check if online
      const isOnline = checkOnlineStatus();

      if (!isOnline) {
        await queueOperation({
          type: 'add_meal',
          date,
          items,
          mealId: meal.id,
          mealGroupId,
          createdAt,
        });
        setError('Offline: Meal saved and will sync when online.');
        setTimeout(() => setError(''), 3000);
        return;
      }

      try {
        // Make API call using abstraction
        await db.food.addMany(date, items, meal.id, { mealGroupId, createdAt });

        // Reload fresh data and update cache
        commitEntries(date, await db.food.getByDate(date));
        setDataVersion((prev) => prev + 1);

        if (carbsFatMissed) {
          toast.info(CARBS_FAT_MISSED_MESSAGE);
        } else {
          toast.success(`${meal.name} added · ${meal.items.length} items`);
        }

      } catch (err) {
        console.error('Error adding meal:', err);

        if (!checkOnlineStatus()) {
          await queueOperation({
            type: 'add_meal',
            date,
            items,
            mealId: meal.id,
            mealGroupId,
            createdAt,
          });
          setError('Connection lost: Meal saved and will sync when online.');
        } else {
          setError('Failed to add meal. Please try again.');
          // Take back only this meal's rows; anything else logged meanwhile stays
          commitEntries(date, listFor().filter((entry) => !tempIds.has(entry.id)));
        }
      }
    } catch (err) {
      // Catch any unexpected errors
      console.error('Unexpected error in handleMealAdd:', err);
    }
  };

  const handleSaveAsMeal = async (name: string, items: FoodItemInput[]) => {
    try {
      await db.meals.create(name, items);

      // Refresh the meals cache so Quick Add and the Meals tab pick it up
      const freshMeals = await db.meals.list();
      setCached(CACHE_KEYS.meals, freshMeals);
      setMeals(freshMeals);

      toast.success('Meal saved. Find it in Meals.');
    } catch (err) {
      console.error('Error saving meal:', err);
      toast.error('Could not save meal. Please try again.');
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    // Invalidate any in-flight background load; this mutation owns the final state
    loadSeqRef.current++;

    try {
      const originalEntries = entries;

      // Optimistic update
      const optimisticEntries = entries.filter((entry) => entry.id !== entryId);
      setEntries(optimisticEntries);

      const cacheKey = CACHE_KEYS.entries(currentDate);
      setCached(cacheKey, optimisticEntries);

      const isOnline = checkOnlineStatus();

      if (!isOnline) {
        await queueOperation({
          type: 'delete_entry',
          date: currentDate,
          entryId,
        });
        setError('Offline: Entry deleted and will sync when online.');
        setTimeout(() => setError(''), 3000);
        return;
      }

      try {
        // Use database abstraction
        await db.food.delete(entryId);

        // Reload fresh data and update cache
        const updatedEntries = await db.food.getByDate(currentDate);
        setEntries(updatedEntries);
        setCached(cacheKey, updatedEntries);
        setDataVersion((prev) => prev + 1);

      } catch (err) {
        console.error('Error deleting entry:', err);

        if (!checkOnlineStatus()) {
          await queueOperation({
            type: 'delete_entry',
            date: currentDate,
            entryId,
          });
          setError('Connection lost: Entry deleted and will sync when online.');
        } else {
          setError('Failed to delete entry. Please try again.');
          setEntries(originalEntries);
          setCached(cacheKey, originalEntries);
        }
      }
    } catch (err) {
      // Catch any unexpected errors
      console.error('Unexpected error in handleDeleteEntry:', err);
    }
  };

  const handleDuplicateEntry = async (entryId: string) => {
    const entryToDuplicate = entries.find((entry) => entry.id === entryId);
    if (!entryToDuplicate) return;

    const { id, entry_date, created_at, user_id, ...foodData } = entryToDuplicate;
    await logShortcut(foodData);
  };

  const handleFrequentItemClick = async (item: FrequentItem) => {
    // Meal chips re-add the whole saved meal in one tap
    if (item.type === 'meal' && item.mealId) {
      const meal = meals.find((m) => m.id === item.mealId);
      if (meal) await handleMealAdd(meal);
      return;
    }

    const { count, type, mealId, itemCount, ...foodData } = item;
    await logShortcut(foodData);
  };

  const navigateDate = (days: number) => {
    const newDateStr = addDaysYMD(currentDate, days);

    // Allow dates up to tomorrow
    if (newDateStr <= maxNavigableDate()) {
      setCurrentDate(newDateStr);
    }
  };

  const goToToday = () => {
    setCurrentDate(appToday());
  };

  // Computed once per render so the label, Today pill, and nav guard always agree
  const isAtMaxDate = currentDate >= maxNavigableDate();
  const isOnToday = currentDate === appToday();

  return (
    <div className="h-full flex flex-col relative">
      {/* Error Message */}
      {error && (
        <div className="fixed top-4 left-1/2 transform -translate-x-1/2 z-50 max-w-lg w-11/12">
          <div className="bg-paper-raised border border-danger/25 rounded-ctrl p-3 shadow-overlay flex items-center gap-2 animate-toast-in">
            <svg className="w-4 h-4 text-danger flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="text-ink text-sm flex-1">{error}</span>
            <button onClick={() => setError('')} className="p-1 text-ink-faint hover:text-ink-muted active:text-ink-soft">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Header: the title, Meals, weight and Settings, on the page itself */}
      <header className="px-4 md:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex items-center h-[52px] pt-2">
          {/* The name gives way on the narrowest phones so the buttons fit */}
          <h1 className="flex-1 min-w-0 truncate text-[15px] font-semibold tracking-[-0.01em] text-ink max-[379px]:sr-only">
            Superhuman Lab
          </h1>
          <button
            type="button"
            onClick={() => router.push('/meals')}
            className="ml-auto h-11 px-2.5 inline-flex items-center gap-1.5 rounded-ctrl text-sm font-medium text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150 whitespace-nowrap"
          >
            <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M7 3v8M5 3v4a2 2 0 004 0V3M7 11v10M17 3c-1.7 0-3 2-3 5v4h3v9" />
            </svg>
            Meals
          </button>
          <WeightButton
            points={weight.points}
            failed={weight.failed}
            date={currentDate}
            isFuture={currentDate > appToday()}
            onOpen={() => setWeightOpen(true)}
          />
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

        {/* Date row: the day, a way back to today, the calendar */}
        <div className="max-w-7xl mx-auto flex items-center justify-between h-[52px]">
          <button
            onClick={() => navigateDate(-1)}
            className="w-11 h-11 -ml-3 flex items-center justify-center rounded-ctrl text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150"
            aria-label="Previous day"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 18l-6-6 6-6" />
            </svg>
          </button>

          <div className="flex items-center">
            <div className="text-center">
              <div className="text-[15px] font-semibold leading-tight text-ink">{dayTitle(currentDate)}</div>
              <div className="text-xs leading-tight text-ink-muted mt-0.5">{daySubtitle(currentDate)}</div>
            </div>
            <button
              onClick={() => setCalendarOpen(true)}
              className="w-11 h-11 flex items-center justify-center rounded-ctrl text-ink-muted hover:text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150"
              aria-label="Open calendar"
            >
              <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="4" y="5" width="16" height="15" rx="2" strokeWidth={1.7} />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M4 10h16M9 3v4M15 3v4" />
              </svg>
            </button>
            {!isOnToday && (
              <button
                onClick={goToToday}
                className="h-11 px-1.5 -ml-1 rounded-ctrl text-[13px] font-medium text-ink hover:text-ink-soft active:opacity-70 transition duration-150 animate-fade-in"
              >
                Today
              </button>
            )}
          </div>

          <button
            onClick={() => navigateDate(1)}
            disabled={isAtMaxDate}
            className="w-11 h-11 -mr-3 flex items-center justify-center rounded-ctrl text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:text-line-strong disabled:bg-transparent disabled:cursor-default"
            aria-label="Next day"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
      </header>

      {/* The day's rings, on the page */}
      <div className="px-4 md:px-6 lg:px-8 pt-1.5">
        <div className="max-w-7xl mx-auto">
          {loading ? (
            // Placeholders match what this person is about to see: one ring
            // per visible number, and the carbs and fat line when it is on
            <div>
              <div className="flex items-start justify-center gap-11">
                {visibility.calories && <SkeletonDonut />}
                {visibility.protein && <SkeletonDonut />}
                {!showsRings && (
                  <div className="min-h-[60px] flex items-center">
                    <Skeleton className="h-4 w-36" />
                  </div>
                )}
              </div>
              {wantsCarbsFat && <Skeleton className="h-3 w-36 mx-auto mt-2.5" />}
            </div>
          ) : (
            <div className="animate-fade-in">
              {showsRings ? (
                <Totals
                  entries={entries}
                  targetCalories={settings.target_calories}
                  targetProtein={settings.target_protein}
                  maintenanceCalories={settings.maintenance_calories}
                  visibility={visibility}
                />
              ) : (
                <DayCountSummary
                  meals={mealGroups.length}
                  items={entries.length}
                  isToday={currentDate === appToday()}
                />
              )}
              <CarbsFatTotals entries={entries} visibility={visibility} />
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Content. A hairline appears at its top edge once the
          list has scrolled, so food never seems to slide under the rings. */}
      <div
        onScroll={(e) => {
          const scrolled = e.currentTarget.scrollTop > 0;
          if (scrolled !== listScrolled) setListScrolled(scrolled);
        }}
        className={`flex-1 overflow-y-auto px-4 md:px-6 lg:px-8 pt-1 pb-6 border-t transition-colors duration-150 ${
          listScrolled ? 'border-line-divider' : 'border-transparent'
        }`}
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div className="max-w-7xl mx-auto">
          {/* Entries */}
          {loading ? (
            <div className="pt-3.5" aria-hidden="true">
              <Skeleton className="h-3.5 w-40 mb-2" />
              <Card className="divide-y divide-line-divider">
                <SkeletonRow />
                <SkeletonRow />
                <SkeletonRow />
              </Card>
            </div>
          ) : (
            <MacroTable
              entries={entries}
              pendingIds={pendingIds}
              meals={mealGroups}
              targetGroupId={mealTarget.isNew ? null : mealTarget.groupId}
              pinned={mealTarget.mode === 'pinned'}
              onPickMeal={handlePickMeal}
              visibility={visibility}
              photos={mealPhotos}
              uploadingPhotoIds={uploadingPhotoIds}
              onAddPhoto={photosEnabled ? handleAddPhoto : undefined}
              onRemovePhoto={handleRemovePhoto}
              onDeleteEntry={handleDeleteEntry}
              onDuplicateEntry={handleDuplicateEntry}
              onSaveAsMeal={handleSaveAsMeal}
              working={working}
              landed={landed}
            />
          )}

          {/* Quick add */}
          {frequentItems.length > 0 && (
            <div className="mt-[18px]">
              <FrequentItems items={frequentItems} onItemClick={handleFrequentItemClick} visibility={visibility} />
            </div>
          )}
        </div>
      </div>

      {/* Chat Input (in-flow footer above the tab bar) */}
      <ChatInput
        onFoodsLogged={handleFoodsLogged}
        onAnalyzeStart={handleAnalyzeStart}
        onAnalyzeProgress={handleAnalyzeProgress}
        onAnalyzeFailed={removePending}
        inputRef={chatInputRef}
        mealTarget={!loading && displayEntries.length > 0 ? mealTarget : null}
        onNewMeal={() => setMealPin('new')}
        onClearPin={() => setMealPin(null)}
      />

      {/* Calendar bottom sheet */}
      <FeatureAnnouncement
        open={announceOpen}
        onExplore={() => {
          dismissAnnouncement();
          router.push('/meals');
        }}
        onDismiss={dismissAnnouncement}
      />

      <CookbookReveal
        cookbook={revealPdf}
        onOpen={() => closeReveal(true)}
        onLater={() => closeReveal(false)}
      />

      <NamePrompt open={namePromptOpen} onSave={handleNameSave} />

      <WeightSheet
        open={weightOpen}
        date={currentDate}
        today={appToday()}
        points={weight.points}
        failed={weight.failed}
        onRetry={weight.reload}
        onSave={weight.save}
        onRemove={weight.remove}
        onClose={() => setWeightOpen(false)}
      />

      <CalendarSheet
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        settings={settings}
        viewedDate={currentDate}
        onSelectDate={(d) => {
          setCurrentDate(d);
          setCalendarOpen(false);
        }}
      />
    </div>
  );
}
