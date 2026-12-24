/**
 * Admin Screen (coaches see it as "Clients"): three tabs.
 *   Clients - the weekly grid: food, training and weight for each client,
 *             with an open row for each day's detail. Opens first.
 *   Library - the training library (programs, workouts, exercises).
 *   Manage  - waiting for access, the user table, access passes and the
 *             food analyser switch (admins); coaches get their clients' table.
 * ABSTRACTION: Uses db.* APIs, never calls Supabase directly
 */

import React, { useState, useEffect, useRef } from 'react';
import { primeClientUnits } from '@/lib/weight-unit';
import { Link } from 'expo-router';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { getWeekStart, getWeeklyStats } from '@/utils/weekly-stats';
import { appToday, addDaysYMD } from '@/utils/date';
import { format, addDays } from 'date-fns';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { Skeleton, SkeletonRow } from '@/components/ui/Skeleton';
import PageTabs from '@/components/admin/PageTabs';
import TopBar from '@/components/nav/TopBar';
import { useSwipePages } from '@/lib/swipe-pages';
import PendingAccess from '@/components/admin/PendingAccess';
import AccessPasses from '@/components/admin/AccessPasses';
import WebSearchSwitch from '@/components/admin/WebSearchSwitch';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import UserActivityTable from '@/components/admin/UserActivityTable';
import UserChips, { ClientsButton } from '@/components/admin/UserChips';
import CoachTable from '@/components/admin/CoachTable';
import CookbookPanel from '@/components/admin/CookbookPanel';
import ClientTrainingPanel from '@/components/training/admin/ClientTrainingPanel';
import TrainingLibraryPanel from '@/components/training/admin/TrainingLibraryPanel';
import type { RowTraining, TrainingDayMarker } from '@/components/admin/CoachTable';
import type { TrainingProgress, TrainingRange, WeekTrainingMarker } from '@/types/training';
import { weekRangeLabel } from '@/utils/training';
import type { WeightTrend } from '@/lib/db-weight';
import { DEFAULT_MACRO_VISIBILITY, MACRO_LABELS, TARGET_FIELDS, flagsFromVisibility, visibilityFromFlags } from '@/utils/macros';
import type { UserMetric, CoachAnalyticsRow, FoodEntry, MacroKey, OptionalMacro, AccessPass } from '@/types';

type AdminTab = 'clients' | 'library' | 'manage';

// Cache TTL: 5 minutes (analytics don't need to be real-time)
const ANALYTICS_CACHE_TTL = 5 * 60 * 1000;

const getTodayDate = (): string => appToday();

export default function AnalyticsScreen() {
  const { user: viewer } = useAuth();

  const [tab, setTab] = useState<AdminTab>('clients');
  const swipeRef = useSwipePages('/analytics', tab, (next) => setTab(next as AdminTab));
  const [userMetrics, setUserMetrics] = useState<UserMetric[]>([]);
  const [coachAnalytics, setCoachAnalytics] = useState<CoachAnalyticsRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingTier, setUpdatingTier] = useState<string | null>(null);
  const [updatingClient, setUpdatingClient] = useState<string | null>(null);
  // Number switches being saved right now, as `${userId}:${macro}`
  const [updatingMacroVisibility, setUpdatingMacroVisibility] = useState<Set<string>>(new Set());
  const [updatingProgram, setUpdatingProgram] = useState<string | null>(null);
  const [updatingMacros, setUpdatingMacros] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [userSelectorOpen, setUserSelectorOpen] = useState(false);
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const USERS_PER_PAGE = 15;
  // 'admin' sees everything; 'coach' sees only their assigned clients
  const [role, setRole] = useState<'admin' | 'coach' | null>(null);
  const [weekStart, setWeekStart] = useState<Date>(() => getWeekStart(getTodayDate()));

  // Access list: grant/boot toggle busy state + pending delete confirmation
  const [updatingAccess, setUpdatingAccess] = useState<string | null>(null);
  const [updatingCoach, setUpdatingCoach] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserMetric | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Access passes: entry codes with limited uses
  const [accessPasses, setAccessPasses] = useState<AccessPass[]>([]);
  const [passBusy, setPassBusy] = useState<string | null>(null);
  const [creatingPass, setCreatingPass] = useState(false);

  // Expandable rows state
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [expandedRowsData, setExpandedRowsData] = useState<Map<string, Record<string, FoodEntry[]>>>(new Map());
  const [expandedRowViewMode, setExpandedRowViewMode] = useState<Map<string, 'table' | 'log'>>(new Map());
  const [loadingExpanded, setLoadingExpanded] = useState<Set<string>>(new Set());

  // Cookbook panel (full-screen takeover for one client)
  const [cookbookUser, setCookbookUser] = useState<{ id: string; email: string } | null>(null);

  // Training: day words for the viewed week, each open row's workouts, and
  // one client's training page (full screen)
  const [weekTraining, setWeekTraining] = useState<WeekTrainingMarker[]>([]);
  const [trainingData, setTrainingData] = useState<Map<string, RowTraining>>(new Map());
  // Each open client's progress, so a done workout shows its last three
  // workouts of every exercise. null: it didn't load.
  const [rowProgress, setRowProgress] = useState<Map<string, TrainingProgress | null>>(new Map());
  const [trainingUser, setTrainingUser] = useState<{ id: string; email: string } | null>(null);

  // Weigh-ins for every client in the grid (null until loaded)
  const [weightTrends, setWeightTrends] = useState<Map<string, WeightTrend> | null>(null);
  const [weightFailed, setWeightFailed] = useState(false);
  const weightRequest = useRef(0);

  useEffect(() => {
    checkAdminAndLoadAnalytics();
  }, [weekStart]);

  const checkAdminAndLoadAnalytics = async () => {
    try {
      // Admins get the full dashboard; coaches a scoped clients view
      const status = await db.rateLimit.getStatus();
      const userRole =
        status.account_type === 'admin' ? 'admin'
        : status.account_type === 'coach' ? 'coach'
        : null;
      setRole(userRole);

      if (!userRole) {
        setLoading(false);
        setError('Access denied: staff privileges required to view this page');
        return;
      }

      await loadAnalytics(false, userRole);
    } catch (err: any) {
      console.error('[Analytics] Error checking role:', err);
      setRole(null);
      setLoading(false);
      setError('Access denied: staff privileges required to view this page');
    }
  };

  const loadAnalytics = async (forceRefresh = false, roleParam?: 'admin' | 'coach') => {
    const effectiveRole = roleParam ?? role;
    if (!effectiveRole) {
      setLoading(false);
      setError('Access denied: staff privileges required to view this page');
      return;
    }

    try {
      setError(null);

      // PHASE 1: Load from cache - INSTANT (skip if force refresh)
      if (!forceRefresh) {
        const cachedData = getCached<{
          users: UserMetric[];
          coach: CoachAnalyticsRow[];
          weekTraining?: WeekTrainingMarker[];
        }>(CACHE_KEYS.analytics);

        if (cachedData) {
          // Show cached data immediately (no loading spinner!)
          setUserMetrics(cachedData.users);
          setCoachAnalytics(cachedData.coach);
          setWeekTraining(cachedData.weekTraining ?? []);
          setLoading(false);

          // Initialize selected users from cache
          if (cachedData.coach.length > 0 && selectedUsers.size === 0) {
            setSelectedUsers(new Set(cachedData.coach.slice(0, 5).map(u => u.user_id)));
          }
        } else {
          // No cache - show loading spinner
          setLoading(true);
        }
      } else {
        setLoading(true);
      }

      // PHASE 2: Fetch fresh data (revalidate in background).
      // Access passes are admin-only; a coach's page doesn't show them, so
      // don't call for them (it would throw).
      const isAdminRole = effectiveRole === 'admin';

      // Small and mutation-driven, so fetched fresh rather than cached
      if (isAdminRole) {
        try {
          setAccessPasses(await db.admin.listPasses());
        } catch (err) {
          console.error('[Analytics] Error loading access passes:', err);
        }
      }

      const usersData = await db.analytics.getUserMetrics();

      const weekStartStr = format(weekStart, 'yyyy-MM-dd');
      const rawCoachData = await db.analytics.getCoachAnalytics(weekStartStr);

      // Weigh-ins load alongside; the grid shows without waiting for them
      loadWeight(rawCoachData.map((u) => u.user_id), weekStartStr);

      // Training words for the viewed week; a failure never takes down the page
      const weekTrainingPromise = db.training.weekMarkers(weekStartStr).catch((err) => {
        console.error('[Analytics] Error loading week training:', err);
        return [] as WeekTrainingMarker[];
      });

      // Use the same getWeeklyStats utility as the dashboard for consistency
      const coachData = await Promise.all(
        rawCoachData.map(async (user) => {
          // Build daily food entries data from the 7 day columns
          const entriesByDate: Record<string, FoodEntry[]> = {};

          for (let i = 0; i < 7; i++) {
            const date = addDays(weekStart, i);
            const dateStr = format(date, 'yyyy-MM-dd');
            const dayNum = i + 1;
            const calories = user[`d${dayNum}_calories` as keyof typeof user] as number;
            const protein = user[`d${dayNum}_protein` as keyof typeof user] as number;

            // Create synthetic entries to match the expected format
            if (calories > 0) {
              entriesByDate[dateStr] = [{
                id: `${user.user_id}-${dateStr}`,
                entry_date: dateStr,
                name: 'Daily Total',
                calories,
                protein,
                created_at: dateStr,
                user_id: user.user_id
              }];
            } else {
              entriesByDate[dateStr] = [];
            }
          }

          // Use getWeeklyStats utility - same logic as dashboard
          const stats = await getWeeklyStats(
            weekStart,
            user.target_calories,
            user.maintenance_calories,
            async () => entriesByDate
          );

          return {
            ...user,
            avg_calories: stats.averages.calories,
            avg_protein: stats.averages.protein,
            daily_deficit: stats.deficit.daily,
            weekly_deficit: stats.deficit.weekly,
            days_logged: stats.daysLogged
          };
        })
      );



      const weekTrainingData = await weekTrainingPromise;

      // Update cache with 5-minute TTL
      setCached(
        CACHE_KEYS.analytics,
        {
          users: usersData,
          coach: coachData,
          weekTraining: weekTrainingData,
        },
        ANALYTICS_CACHE_TTL
      );

      // Update UI silently (data already showing if cached)
      setUserMetrics(usersData);
      setCoachAnalytics(coachData);
      setWeekTraining(weekTrainingData);

      // Initialize selected users if not already set
      if (coachData.length > 0 && selectedUsers.size === 0) {
        setSelectedUsers(new Set(coachData.slice(0, 5).map(u => u.user_id)));
      }
    } catch (err: any) {
      console.error('[Analytics] Error loading analytics:', err);
      const errorMessage = err?.message || 'Failed to load analytics data';
      setError(errorMessage);

      // If it's an admin access error, show specific message
      if (errorMessage.includes('Admin') || errorMessage.includes('admin')) {
        setError('Access denied: Admin privileges required to view analytics');
      }
    } finally {
      setLoading(false);
    }
  };

  // Weigh-ins for every client in the grid in one call: their latest, and
  // each weigh-in from 90 days back (or from the week on screen, if that is
  // older). A newer request wins; a failure shows in the Weight column.
  const loadWeight = async (userIds: string[], weekStartStr: string) => {
    const request = ++weightRequest.current;
    setWeightFailed(false);
    const ninetyBack = addDaysYMD(getTodayDate(), -90);
    const from = weekStartStr < ninetyBack ? weekStartStr : ninetyBack;
    try {
      const [trends] = await Promise.all([
        db.weight.trends(userIds, from),
        // Each client's kg or lbs, so their numbers first appear in their
        // unit. If this fails they read in kilograms, as stored.
        primeClientUnits(userIds).catch((err) => console.error('[Analytics] Error loading kg or lbs:', err)),
      ]);
      if (request === weightRequest.current) setWeightTrends(trends);
    } catch (err) {
      console.error('[Analytics] Error loading weigh-ins:', err);
      if (request === weightRequest.current) {
        setWeightTrends(null);
        setWeightFailed(true);
      }
    }
  };

  const handleTierChange = async (userId: string, newTier: 'basic' | 'pro' | 'admin' | 'coach') => {
    setUpdatingTier(userId);
    try {
      await db.analytics.updateUserTier(userId, newTier);

      // Reload analytics and update cache
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error updating tier:', err);
    } finally {
      setUpdatingTier(null);
    }
  };

  const handleClientToggle = async (userId: string, currentValue: boolean) => {
    setUpdatingClient(userId);
    try {
      await db.analytics.toggleClientFlag(userId, !currentValue);

      // Reload analytics and update cache
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error toggling client flag:', err);
    } finally {
      setUpdatingClient(null);
    }
  };

  const handleCreatePass = async (code: string, maxUses: number): Promise<boolean> => {
    setCreatingPass(true);
    try {
      await db.admin.createPass(code, maxUses);
      setAccessPasses(await db.admin.listPasses());
      return true;
    } catch (err: any) {
      console.error('Error creating pass:', err);
      toast.error(err?.message || 'Failed to create the pass');
      return false;
    } finally {
      setCreatingPass(false);
    }
  };

  const handleTogglePass = async (pass: AccessPass) => {
    setPassBusy(pass.id);
    try {
      await db.admin.setPassActive(pass.id, !pass.active);
      setAccessPasses(await db.admin.listPasses());
    } catch (err) {
      console.error('Error toggling pass:', err);
      toast.error('Failed to update the pass');
    } finally {
      setPassBusy(null);
    }
  };

  const handleDeletePass = async (pass: AccessPass) => {
    setPassBusy(pass.id);
    try {
      await db.admin.deletePass(pass.id);
      setAccessPasses(await db.admin.listPasses());
    } catch (err) {
      console.error('Error deleting pass:', err);
      toast.error('Failed to delete the pass');
    } finally {
      setPassBusy(null);
    }
  };

  const handleCoachAssign = async (userId: string, coachId: string | null) => {
    setUpdatingCoach(userId);
    try {
      await db.analytics.assignCoach(userId, coachId);

      // Reload analytics and update cache
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error assigning coach:', err);
      toast.error('Failed to assign coach');
    } finally {
      setUpdatingCoach(null);
    }
  };

  // Five switches per client: calories, protein, carbs, fat, saturated fat. The button
  // flips the moment it is tapped and goes back if the save fails. The
  // cached copy is patched too, so nothing reloads and the table never
  // blinks between two taps.
  const handleMacroVisibilityToggle = async (user: UserMetric, macro: MacroKey) => {
    const savingKey = `${user.user_id}:${macro}`;
    const next = !visibilityFromFlags(user)[macro];

    const setSwitch = (visible: boolean) => {
      const patch = (list: UserMetric[]) =>
        list.map((row) => {
          if (row.user_id !== user.user_id) return row;
          return { ...row, ...flagsFromVisibility({ ...visibilityFromFlags(row), [macro]: visible }) };
        });
      setUserMetrics(patch);
      const cached = getCached<{ users: UserMetric[] }>(CACHE_KEYS.analytics);
      if (cached) {
        setCached(CACHE_KEYS.analytics, { ...cached, users: patch(cached.users) }, ANALYTICS_CACHE_TTL);
      }
    };

    setUpdatingMacroVisibility((prev) => new Set(prev).add(savingKey));
    setSwitch(next);
    try {
      await db.analytics.setMacroVisibility(user.user_id, macro, next);

      const { name, plural } = MACRO_LABELS[macro];
      const who = user.full_name?.trim().split(/\s+/)[0] || 'this client';
      toast.success(`${name} ${plural ? 'are' : 'is'} now ${next ? 'shown to' : 'hidden from'} ${who}.`);
    } catch (err) {
      console.error('Error updating macro visibility:', err);
      setSwitch(!next);
      toast.error('Could not update. Please try again.');
    } finally {
      setUpdatingMacroVisibility((prev) => {
        const remaining = new Set(prev);
        remaining.delete(savingKey);
        return remaining;
      });
    }
  };

  // A daily target for carbs, fat or saturated fat, or null to clear it. The
  // list and its cached copy are patched once it is saved, like the switches
  // above, so nothing reloads. True when it was saved; the box goes back to
  // its old number when it was not.
  const handleMacroTarget = async (user: UserMetric, macro: OptionalMacro, grams: number | null): Promise<boolean> => {
    try {
      await db.analytics.setMacroTarget(user.user_id, macro, grams);

      const patch = (list: UserMetric[]) =>
        list.map((row) => (row.user_id === user.user_id ? { ...row, [TARGET_FIELDS[macro]]: grams } : row));
      setUserMetrics(patch);
      const cached = getCached<{ users: UserMetric[] }>(CACHE_KEYS.analytics);
      if (cached) {
        setCached(CACHE_KEYS.analytics, { ...cached, users: patch(cached.users) }, ANALYTICS_CACHE_TTL);
      }

      const { name } = MACRO_LABELS[macro];
      const who = user.full_name?.trim().split(/\s+/)[0] || 'this client';
      toast.success(grams === null ? `${name} target removed for ${who}.` : `${name} target for ${who} is now ${grams}g.`);
      return true;
    } catch (err) {
      console.error('Error updating macro target:', err);
      toast.error('Could not save the target. Please try again.');
      return false;
    }
  };

  // The Program switch: whether this client sees the Program tab at all.
  // Off for everyone until the owner turns it on. Like the number switches,
  // the button flips the moment it is tapped and goes back if the save
  // fails; the client sees the change the next time they open the app.
  const handleProgramToggle = async (user: UserMetric) => {
    const next = user.program_enabled !== true;

    const setSwitch = (shown: boolean) => {
      const patch = (list: UserMetric[]) =>
        list.map((row) => (row.user_id === user.user_id ? { ...row, program_enabled: shown } : row));
      setUserMetrics(patch);
      const cached = getCached<{ users: UserMetric[] }>(CACHE_KEYS.analytics);
      if (cached) {
        setCached(CACHE_KEYS.analytics, { ...cached, users: patch(cached.users) }, ANALYTICS_CACHE_TTL);
      }
    };

    setUpdatingProgram(user.user_id);
    setSwitch(next);
    try {
      await db.analytics.setProgramEnabled(user.user_id, next);

      const who = user.full_name?.trim().split(/\s+/)[0] || 'this client';
      toast.success(`Program is now ${next ? 'shown to' : 'hidden from'} ${who}.`);
    } catch (err) {
      console.error('Error updating the Program switch:', err);
      setSwitch(!next);
      toast.error('Could not update. Please try again.');
    } finally {
      setUpdatingProgram(null);
    }
  };

  const handleMacroUpdate = async (
    userId: string,
    maintenance: number,
    target: number,
    protein: number
  ) => {
    setUpdatingMacros(userId);
    try {
      await db.analytics.updateUserMacros(userId, maintenance, target, protein);

      // Update local state optimistically
      setUserMetrics(prev =>
        prev.map(user =>
          user.user_id === userId
            ? {
                ...user,
                maintenance_calories: maintenance,
                target_calories: target,
                target_protein: protein,
              }
            : user
        )
      );

      // Reload analytics to sync with server
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error updating user macros:', err);
      toast.error('Failed to update macros');
    } finally {
      setUpdatingMacros(null);
    }
  };

  const handleAccessToggle = async (userId: string, currentValue: boolean) => {
    setUpdatingAccess(userId);
    try {
      await db.analytics.setAccess(userId, !currentValue);

      // Reload analytics and update cache
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error updating access:', err);
      toast.error('Failed to update access');
    } finally {
      setUpdatingAccess(null);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await db.analytics.deleteUser(deleteTarget.user_id);
      toast.success(`${deleteTarget.full_name ?? deleteTarget.email} deleted`);
      setDeleteTarget(null);
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err: any) {
      console.error('Error deleting user:', err);
      toast.error(err?.message || 'Failed to delete account');
    } finally {
      setDeleting(false);
    }
  };

  const toggleUserSelection = (userId: string) => {
    setSelectedUsers(prev => {
      const newSet = new Set(prev);
      if (newSet.has(userId)) {
        newSet.delete(userId);
      } else {
        newSet.add(userId);
      }
      return newSet;
    });
  };

  const selectAllUsers = () => {
    setSelectedUsers(new Set(coachAnalytics.map(u => u.user_id)));
  };

  const deselectAllUsers = () => {
    setSelectedUsers(new Set());
  };

  const navigateWeek = (direction: number) => {
    const newWeekStart = new Date(weekStart);
    newWeekStart.setDate(newWeekStart.getDate() + direction * 7);

    // Don't allow navigating to future weeks
    if (direction > 0) {
      const currentWeekStart = getWeekStart(getTodayDate());
      if (format(newWeekStart, 'yyyy-MM-dd') > format(currentWeekStart, 'yyyy-MM-dd')) {
        return;
      }
    }

    // Clear expanded rows cache when changing weeks
    setExpandedRowsData(new Map());
    setTrainingData(new Map());
    setWeightTrends(null);
    setWeekStart(newWeekStart);
  };

  const goToCurrentWeek = () => {
    // Clear expanded rows cache when changing weeks
    setExpandedRowsData(new Map());
    setTrainingData(new Map());
    setWeightTrends(null);
    setWeekStart(getWeekStart(getTodayDate()));
  };

  const isCurrentWeek = () => {
    const currentWeekStart = getWeekStart(getTodayDate());
    return format(weekStart, 'yyyy-MM-dd') === format(currentWeekStart, 'yyyy-MM-dd');
  };

  const toggleExpand = async (userId: string) => {
    const newExpanded = new Set(expandedRows);

    if (newExpanded.has(userId)) {
      // Collapse
      newExpanded.delete(userId);
      setExpandedRows(newExpanded);
    } else {
      // Expand - load data if not cached
      newExpanded.add(userId);
      setExpandedRows(newExpanded);

      if (!expandedRowsData.has(userId)) {
        await loadWeeklyEntries(userId);
      }
    }
  };

  const loadWeeklyEntries = async (userId: string) => {
    setLoadingExpanded(prev => new Set(prev).add(userId));

    try {
      const weekEnd = addDays(weekStart, 6);
      const startDate = format(weekStart, 'yyyy-MM-dd');
      const endDate = format(weekEnd, 'yyyy-MM-dd');


      // Use admin function to fetch entries for any user. A food logged
      // from a photo carries its own pointer to it, so photos need no
      // separate load here (DayTimeline asks for the links it shows).
      const [userEntries, userTraining] = await Promise.all([
        db.analytics.getUserFoodEntries(userId, startDate, endDate),
        // Training sits under the food; a hiccup here never blocks the food log
        db.training.getRange(userId, startDate, endDate).catch((err) => {
          console.error('[Analytics] Error loading training:', err);
          return null;
        }),
      ]);
      // Tagged with its week, so a load that lands after a week change never shows
      setTrainingData(prev => new Map(prev).set(userId, { week: startDate, range: userTraining }));
      loadRowProgress(userId, userTraining);
      const groupedByDate: Record<string, FoodEntry[]> = {};

      // Initialize all 7 days with empty arrays
      for (let i = 0; i < 7; i++) {
        const date = addDays(weekStart, i);
        const dateStr = format(date, 'yyyy-MM-dd');
        groupedByDate[dateStr] = [];
      }

      // Fill in the actual entries
      userEntries.forEach(entry => {
        if (!groupedByDate[entry.entry_date]) {
          groupedByDate[entry.entry_date] = [];
        }
        groupedByDate[entry.entry_date].push(entry);
      });

      // Sort each day's entries chronologically so timestamps and meal gaps read in order
      Object.values(groupedByDate).forEach(dayEntries => {
        dayEntries.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      });


      // Update cache
      setExpandedRowsData(prev => new Map(prev).set(userId, groupedByDate));

      // An open client starts on Log; a choice already made for them is kept
      if (!expandedRowViewMode.has(userId)) {
        setExpandedRowViewMode(prev => new Map(prev).set(userId, 'log'));
      }
    } catch (err) {
      console.error('[Analytics] Error loading weekly entries:', err);
      console.error('[Analytics] Full error:', err);
    } finally {
      setLoadingExpanded(prev => {
        const newSet = new Set(prev);
        newSet.delete(userId);
        return newSet;
      });
    }
  };

  const updateViewMode = (userId: string, mode: 'table' | 'log') => {
    setExpandedRowViewMode(prev => new Map(prev).set(userId, mode));
  };

  const settingsLink = (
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
  );

  if (error) {
    return (
      <div ref={swipeRef} className="flex flex-col h-[calc(100dvh-var(--safe-top))] bg-paper">
        {/* A wide screen has no bottom bar: without this, a failed load is a dead end */}
        <TopBar right={settingsLink} />
        <div className="flex-1 flex items-center justify-center p-12">
          <div className="max-w-md bg-paper-raised rounded-card border border-danger-soft p-6 shadow-card">
            <div className="flex items-start gap-3">
              <svg className="w-6 h-6 text-danger flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <div className="flex-1">
                <h3 className="text-sm font-semibold tracking-tight text-ink mb-1">Couldn't load this page</h3>
                <p className="text-sm text-ink-soft mb-4">{error}</p>
                <Button variant="primary" onClick={() => loadAnalytics(true)}>
                  Try again
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !role) {
    return (
      <div ref={swipeRef} className="h-[calc(100dvh-var(--safe-top))] overflow-y-auto bg-paper">
        <TopBar right={settingsLink} />
        <div className="max-w-7xl mx-auto p-3 md:p-4">
          {/* Title and tabs */}
          <div className="py-3 flex items-center justify-between gap-3 flex-wrap">
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-9 w-64 rounded-full" />
          </div>

          {/* Week row and grid */}
          <div className="mt-4 flex items-center justify-between gap-3 h-8">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-28" />
          </div>
          <div className="mt-2.5 bg-paper-raised rounded-card border border-line p-4">
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </div>
      </div>
    );
  }

  const filteredCoachAnalytics = coachAnalytics.filter(user => selectedUsers.has(user.user_id));

  // Clients with nothing logged on 2+ elapsed days of the viewed week get a
  // red chip. Only days strictly before "today" count — today isn't over yet,
  // and future days of the current week can't be missed.
  const flaggedUsers = new Set<string>();
  {
    const today = getTodayDate();
    for (const user of coachAnalytics) {
      let missed = 0;
      for (let i = 0; i < 7; i++) {
        const dateStr = format(addDays(weekStart, i), 'yyyy-MM-dd');
        if (dateStr >= today) break;
        const calories = user[`d${i + 1}_calories` as keyof CoachAnalyticsRow] as number;
        if (!calories) missed++;
      }
      if (missed >= 2) flaggedUsers.add(user.user_id);
    }
  }

  // Training words for a day cell: trained (any set ticked), missed (a
  // past workout never started), planned (today or later); cardio when ticked
  const trainingMarkerFor = (userId: string, dateStr: string): TrainingDayMarker | null => {
    const row = weekTraining.find(r => r.client_id === userId && r.day === dateStr);
    if (!row) return null;
    const word: TrainingDayMarker['word'] =
      row.done > 0 || row.logged > 0 ? 'trained'
        : row.sessions > 0 ? (dateStr < getTodayDate() ? 'missed' : 'planned')
        : null;
    if (!word && row.cardio_minutes <= 0) return null;
    return { word, cardio: row.cardio_minutes > 0 };
  };

  // After a training change: fresh day words, and fresh training in open rows
  const refreshTraining = async () => {
    const startDate = format(weekStart, 'yyyy-MM-dd');
    const endDate = format(addDays(weekStart, 6), 'yyyy-MM-dd');
    try {
      setWeekTraining(await db.training.weekMarkers(startDate));
    } catch (err) {
      console.error('[Analytics] Error refreshing week training:', err);
    }
    for (const userId of expandedRows) loadRowTraining(userId, startDate, endDate);
  };

  // The workouts before the ones in an open row. Asked for only when the week
  // has logged sets to put beside them; a failure shows in the row with Try again.
  const loadRowProgress = (userId: string, range: TrainingRange | null) => {
    if (!range?.sessions.some((session) => session.sets.length > 0)) return;
    db.training
      .progress(userId, getTodayDate())
      .then((progress) => setRowProgress(prev => new Map(prev).set(userId, progress)))
      .catch((err) => {
        console.error('[Analytics] Error loading earlier workouts:', err);
        setRowProgress(prev => new Map(prev).set(userId, null));
      });
  };

  // One open row's training for a week; a failure shows in the row with Try again
  const loadRowTraining = (userId: string, startDate: string, endDate: string) =>
    db.training
      .getRange(userId, startDate, endDate)
      .then((range) => {
        setTrainingData(prev => new Map(prev).set(userId, { week: startDate, range }));
        loadRowProgress(userId, range);
      })
      .catch((err) => {
        console.error('[Analytics] Error loading training:', err);
        setTrainingData(prev => new Map(prev).set(userId, { week: startDate, range: null }));
      });

  const retryTraining = (userId: string) =>
    loadRowTraining(userId, format(weekStart, 'yyyy-MM-dd'), format(addDays(weekStart, 6), 'yyyy-MM-dd'));

  // A client's number switches. Staff views show carbs, fat and saturated
  // fat only for a client who is shown them.
  const macroVisibilityFor = (userId: string) => {
    const user = userMetrics.find(u => u.user_id === userId);
    return user ? visibilityFromFlags(user) : DEFAULT_MACRO_VISIBILITY;
  };

  // New signups (and booted users) awaiting an access grant
  const pendingUsers = userMetrics.filter(user => !user.access_granted);

  // Coach-tier users for the assignment dropdown
  const coachOptions = userMetrics
    .filter(user => user.account_type === 'coach')
    .map(user => ({ user_id: user.user_id, label: user.full_name ?? user.email }));

  // Search and sort user metrics
  const filteredAndSortedUserMetrics = userMetrics
    // Filter by search query (name or email)
    .filter(user =>
      searchQuery === '' ||
      user.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user.full_name ?? '').toLowerCase().includes(searchQuery.toLowerCase())
    )
    // Sort by: 1) client status (true first), 2) food logs count (descending)
    .sort((a, b) => {
      // First sort by client status (clients first)
      if (a.client !== b.client) {
        return a.client ? -1 : 1;
      }
      // Then sort by food logs count (descending)
      return b.food_logs_count - a.food_logs_count;
    });

  // Pagination for user metrics
  const totalPages = Math.ceil(filteredAndSortedUserMetrics.length / USERS_PER_PAGE);
  const paginatedUserMetrics = filteredAndSortedUserMetrics.slice(
    (currentPage - 1) * USERS_PER_PAGE,
    currentPage * USERS_PER_PAGE
  );

  const tabs = [
    { value: 'clients' as const, label: 'Clients' },
    { value: 'library' as const, label: 'Library' },
    {
      value: 'manage' as const,
      label: 'Manage',
      count: role === 'admin' ? pendingUsers.length : 0,
      countLabel: `${pendingUsers.length} waiting for access`,
    },
  ];

  const libraryClients = coachAnalytics
    .map(u => ({ id: u.user_id, name: u.full_name ?? u.email }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // The week on screen, with its arrows: under the tabs on a phone, beside
  // them on a wide screen
  const weekStepper = (
    <div className="flex items-center gap-0.5 text-sm font-medium text-ink tabular-nums">
      <button
        onClick={() => navigateWeek(-1)}
        aria-label="Previous week"
        className="w-8 h-8 rounded-full flex items-center justify-center text-ink-soft hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
      </button>
      <span className="px-0.5">
        {weekRangeLabel(format(weekStart, 'yyyy-MM-dd'))} {format(addDays(weekStart, 6), 'yyyy')}
      </span>
      <button
        onClick={() => navigateWeek(1)}
        disabled={isCurrentWeek()}
        aria-label="Next week"
        className="w-8 h-8 rounded-full flex items-center justify-center text-ink-soft hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150 disabled:opacity-30 disabled:pointer-events-none"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
      </button>
      {!isCurrentWeek() && (
        <Button variant="text" size="sm" className="ml-2 px-1 animate-fade-in" onClick={goToCurrentWeek}>
          This week
        </Button>
      )}
    </div>
  );

  // Which clients the grid shows
  const clientsButton = coachAnalytics.length > 0 && (
    <ClientsButton
      selected={filteredCoachAnalytics.length}
      total={coachAnalytics.length}
      open={userSelectorOpen}
      onToggleOpen={() => setUserSelectorOpen(!userSelectorOpen)}
    />
  );

  const refreshButton = (
    <Button variant="text" size="sm" className="px-2" onClick={() => loadAnalytics(true)}>
      Refresh
    </Button>
  );

  return (
    <div ref={swipeRef} className="h-[calc(100dvh-var(--safe-top))] overflow-y-auto bg-paper">
      {/* Wide screen: the top bar, with Refresh and Settings on its right */}
      <div className="hidden md:block sticky top-0 z-30">
        <TopBar
          right={
            <>
              {refreshButton}
              {settingsLink}
            </>
          }
        />
      </div>

      <div className="max-w-[1600px] mx-auto px-3 pb-3 md:px-7 md:pb-7 animate-fade-in">
        {/* Phone: a sticky frosted header with the title and the tabs */}
        <div data-swipe-header className="md:hidden sticky top-0 z-30 -mx-3 px-4 pt-3 pb-3 bg-paper/85 backdrop-blur-md border-b border-line/70">
          <div className="flex items-center gap-x-3 gap-y-2 flex-wrap">
            <h1 className="t-title-sm flex-1">{role === 'coach' ? 'Clients' : 'Admin'}</h1>
            <div className="flex items-center gap-1">
              {refreshButton}
              {settingsLink}
            </div>
            {/* The tabs get their own line under the title */}
            <div className="w-full">
              <PageTabs tabs={tabs} value={tab} onChange={setTab} />
            </div>
          </div>
        </div>

        {/* Wide screen: one line under the top bar. The tabs, then (on
            Clients) the week and the client picker. */}
        <div className="hidden md:flex items-center gap-x-5 pt-4">
          <PageTabs tabs={tabs} value={tab} onChange={setTab} />
          {tab === 'clients' && weekStepper}
          {tab === 'clients' && <div className="ml-auto">{clientsButton}</div>}
        </div>

        {/* CLIENTS: the weekly grid (the main screen) */}
        {tab === 'clients' && (
          <div key="clients" data-swipe-content className="animate-fade-in">
            {role === 'admin' && pendingUsers.length > 0 && (
              <button
                onClick={() => setTab('manage')}
                className="mt-4 w-full flex items-center justify-between gap-3 rounded-card border border-warn/40 bg-paper-raised px-4 py-3 shadow-card text-left hover:bg-paper-inset active:bg-paper-deep transition duration-150"
              >
                <span className="flex items-center gap-2 text-sm text-ink">
                  <span className="w-2 h-2 rounded-full bg-warn shrink-0" aria-hidden="true" />
                  {pendingUsers.length === 1
                    ? '1 person is waiting for access.'
                    : `${pendingUsers.length} people are waiting for access.`}
                </span>
                <span className="shrink-0 inline-flex items-center gap-0.5 text-sm font-medium text-ink">
                  Review
                  <svg className="w-4 h-4 text-ink-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </span>
              </button>
            )}

            {/* Phone: the week and the client picker on their own line */}
            <div className="md:hidden mt-4 flex items-center justify-between gap-x-3 gap-y-1 flex-wrap">
              {weekStepper}
              {clientsButton}
            </div>

            {userSelectorOpen && coachAnalytics.length > 0 && (
              <div className="mt-2 md:mt-3">
                <UserChips
                  users={coachAnalytics}
                  flaggedUsers={flaggedUsers}
                  selectedUsers={selectedUsers}
                  onToggleUser={toggleUserSelection}
                  onSelectAll={selectAllUsers}
                  onClear={deselectAllUsers}
                />
              </div>
            )}

            <div className="mt-2.5 md:mt-3 bg-paper-raised rounded-card border border-line overflow-hidden">
              {coachAnalytics.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm text-ink-muted">No clients yet</p>
                </div>
              ) : filteredCoachAnalytics.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-ink">No clients chosen</p>
                  <p className="text-xs text-ink-muted mt-1">Choose whose week to see.</p>
                  {!userSelectorOpen && (
                    <Button variant="secondary" size="sm" className="mt-4" onClick={() => setUserSelectorOpen(true)}>
                      Choose clients
                    </Button>
                  )}
                </div>
              ) : (
                <CoachTable
                  users={filteredCoachAnalytics}
                  weekStart={weekStart}
                  expandedRows={expandedRows}
                  loadingExpanded={loadingExpanded}
                  expandedRowsData={expandedRowsData}
                  expandedRowViewMode={expandedRowViewMode}
                  onToggleExpand={toggleExpand}
                  onUpdateViewMode={updateViewMode}
                  getTimezone={(userId) => userMetrics.find(u => u.user_id === userId)?.timezone}
                  getMacroVisibility={macroVisibilityFor}
                  onOpenCookbook={(userId, email) => setCookbookUser({ id: userId, email })}
                  weightTrends={weightTrends ?? undefined}
                  weightLoading={weightTrends === null && !weightFailed}
                  weightFailed={weightFailed}
                  onRetryWeight={() =>
                    loadWeight(coachAnalytics.map(u => u.user_id), format(weekStart, 'yyyy-MM-dd'))
                  }
                  getTrainingMarker={trainingMarkerFor}
                  trainingData={trainingData}
                  trainingProgress={rowProgress}
                  onOpenTraining={(userId, email) => setTrainingUser({ id: userId, email })}
                  onRetryTraining={retryTraining}
                />
              )}
            </div>
          </div>
        )}

        {/* LIBRARY: programs, workouts and exercises for every client */}
        {tab === 'library' && viewer && (
          <div key="library" data-swipe-content className="mt-4 animate-fade-in">
            <TrainingLibraryPanel
              inline
              role={role}
              viewerId={viewer.id}
              clients={libraryClients}
              onAssigned={refreshTraining}
            />
          </div>
        )}

        {/* MANAGE: everything else, most used first */}
        {tab === 'manage' && (
          <div key="manage" data-swipe-content className="mt-4 space-y-4 animate-fade-in pb-8">
            {role === 'admin' && (
              <PendingAccess
                users={pendingUsers}
                busyUserId={updatingAccess}
                onGrant={(userId) => handleAccessToggle(userId, false)}
                onDelete={(user) => setDeleteTarget(user)}
              />
            )}

            <UserActivityTable
              users={paginatedUserMetrics}
              filteredCount={filteredAndSortedUserMetrics.length}
              totalCount={userMetrics.length}
              usersPerPage={USERS_PER_PAGE}
              searchQuery={searchQuery}
              onSearchChange={(value) => {
                setSearchQuery(value);
                setCurrentPage(1); // Reset to first page on search
              }}
              currentPage={currentPage}
              totalPages={totalPages}
              onPrevPage={() => setCurrentPage(prev => Math.max(1, prev - 1))}
              onNextPage={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
              viewerRole={role}
              coaches={role === 'admin' ? coachOptions : []}
              updatingTier={updatingTier}
              updatingClient={updatingClient}
              updatingMacroVisibility={updatingMacroVisibility}
              updatingProgram={updatingProgram}
              updatingAccess={updatingAccess}
              updatingCoach={updatingCoach}
              updatingMacros={updatingMacros}
              onTierChange={handleTierChange}
              onClientToggle={handleClientToggle}
              onMacroVisibilityToggle={handleMacroVisibilityToggle}
              onMacroTarget={handleMacroTarget}
              onProgramToggle={handleProgramToggle}
              onAccessToggle={handleAccessToggle}
              onCoachAssign={handleCoachAssign}
              onDeleteUser={(user) => setDeleteTarget(user)}
              onMacroUpdate={handleMacroUpdate}
            />

            {role === 'admin' && (
              <AccessPasses
                passes={accessPasses}
                busyId={passBusy}
                creating={creatingPass}
                onCreate={handleCreatePass}
                onToggleActive={handleTogglePass}
                onDelete={handleDeletePass}
              />
            )}

            {/* The one switch for the food analyser's web search, for everyone */}
            {role === 'admin' && <WebSearchSwitch />}
          </div>
        )}
      </div>

      {cookbookUser && (
        <CookbookPanel
          userId={cookbookUser.id}
          email={cookbookUser.email}
          fullName={userMetrics.find(u => u.user_id === cookbookUser.id)?.full_name ?? null}
          onClose={() => setCookbookUser(null)}
        />
      )}

      {trainingUser && (
        <ClientTrainingPanel
          userId={trainingUser.id}
          email={trainingUser.email}
          fullName={userMetrics.find(u => u.user_id === trainingUser.id)?.full_name ?? null}
          foodTargets={
            userMetrics.find(u => u.user_id === trainingUser.id) ??
            coachAnalytics.find(u => u.user_id === trainingUser.id) ??
            null
          }
          onClose={() => setTrainingUser(null)}
          onChanged={refreshTraining}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Delete ${deleteTarget?.full_name ?? deleteTarget?.email ?? ''}?`}
        message="This permanently deletes the account and every log, meal, workout, weigh-in and cookbook attached to it. There is no undo."
        confirmLabel={deleting ? 'Deleting…' : 'Delete forever'}
        destructive
        onConfirm={handleDeleteUser}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
}
