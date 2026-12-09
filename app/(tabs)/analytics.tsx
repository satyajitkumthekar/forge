/**
 * Analytics Screen - Admin Dashboard
 * Shows system-wide metrics and user management
 * ABSTRACTION: Uses db.analytics APIs, never calls Supabase directly
 */

import React, { useState, useEffect } from 'react';
import { Link } from 'expo-router';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/database';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { getWeekStart, formatWeekRange, getWeeklyStats } from '@/utils/weekly-stats';
import { appToday, addDaysYMD } from '@/utils/date';
import { format, addDays } from 'date-fns';
import { formatLogTime24 } from '@/components/admin/helpers';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/Skeleton';
import StatTile from '@/components/admin/StatTile';
import SectionDisclosure from '@/components/admin/SectionDisclosure';
import PendingAccess from '@/components/admin/PendingAccess';
import AccessPasses from '@/components/admin/AccessPasses';
import WebSearchSwitch from '@/components/admin/WebSearchSwitch';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import WeekSelector from '@/components/admin/WeekSelector';
import UserActivityTable from '@/components/admin/UserActivityTable';
import UserChips from '@/components/admin/UserChips';
import CoachTable from '@/components/admin/CoachTable';
import CookbookPanel from '@/components/admin/CookbookPanel';
import ReflectionsPanel from '@/components/admin/ReflectionsPanel';
import ClientTrainingPanel from '@/components/training/admin/ClientTrainingPanel';
import TrainingLibraryPanel from '@/components/training/admin/TrainingLibraryPanel';
import TrainingLibraryCard from '@/components/training/admin/TrainingLibraryCard';
import type { RowTraining, TrainingDayMarker } from '@/components/admin/CoachTable';
import type { WeekTrainingMarker } from '@/types/training';
import { DEFAULT_MACRO_VISIBILITY, MACRO_LABELS, visibilityFromFlags } from '@/utils/macros';
import type { AnalyticsSummary, UserMetric, CoachAnalyticsRow, FoodEntry, MacroKey, MealCoachingAnalysis, MealPhoto, WeekReflectionMarker, AccessPass } from '@/types';

// Cache TTL: 5 minutes (analytics don't need to be real-time)
const ANALYTICS_CACHE_TTL = 5 * 60 * 1000;

const getTodayDate = (): string => appToday();

export default function AnalyticsScreen() {
  const { signOut, user: viewer } = useAuth();

  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [userMetrics, setUserMetrics] = useState<UserMetric[]>([]);
  const [coachAnalytics, setCoachAnalytics] = useState<CoachAnalyticsRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingTier, setUpdatingTier] = useState<string | null>(null);
  const [updatingClient, setUpdatingClient] = useState<string | null>(null);
  const [updatingReflections, setUpdatingReflections] = useState<string | null>(null);
  // Number switches being saved right now, as `${userId}:${macro}`
  const [updatingMacroVisibility, setUpdatingMacroVisibility] = useState<Set<string>>(new Set());
  const [updatingMealPhotos, setUpdatingMealPhotos] = useState<string | null>(null);
  const [updatingMacros, setUpdatingMacros] = useState<string | null>(null);
  const [updatingReminder, setUpdatingReminder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [appAnalyticsOpen, setAppAnalyticsOpen] = useState(false);
  const [userSelectorOpen, setUserSelectorOpen] = useState(true);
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
  // Meal photos per client for the shown week, keyed by meal id
  const [mealPhotosData, setMealPhotosData] = useState<Map<string, Record<string, MealPhoto>>>(new Map());
  const [expandedRowViewMode, setExpandedRowViewMode] = useState<Map<string, 'table' | 'log' | 'coaching'>>(new Map());
  const [loadingExpanded, setLoadingExpanded] = useState<Set<string>>(new Set());
  const [coachingAnalysisData, setCoachingAnalysisData] = useState<Map<string, MealCoachingAnalysis>>(new Map());
  const [loadingCoaching, setLoadingCoaching] = useState<Set<string>>(new Set());

  // Anchor-cookbook panel (full-screen takeover for one client)
  const [cookbookUser, setCookbookUser] = useState<{ id: string; email: string } | null>(null);

  // Morning-practice reflections: ledger markers for the viewed week + the
  // per-client panel (full-screen takeover, like cookbooks)
  const [weekReflections, setWeekReflections] = useState<WeekReflectionMarker[]>([]);
  const [reflectionsUser, setReflectionsUser] = useState<{ id: string; email: string; focusDate?: string } | null>(null);

  // Training: day words for the viewed week, each open row's workouts, and
  // the two full-screen panels (the library, one client's training)
  const [weekTraining, setWeekTraining] = useState<WeekTrainingMarker[]>([]);
  const [trainingData, setTrainingData] = useState<Map<string, RowTraining>>(new Map());
  const [trainingUser, setTrainingUser] = useState<{ id: string; email: string } | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryKey, setLibraryKey] = useState(0);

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
          summary: AnalyticsSummary | null;
          users: UserMetric[];
          coach: CoachAnalyticsRow[];
          weekReflections?: WeekReflectionMarker[];
          weekTraining?: WeekTrainingMarker[];
        }>(CACHE_KEYS.analytics);

        if (cachedData) {
          // Show cached data immediately (no loading spinner!)
          setSummary(cachedData.summary);
          setUserMetrics(cachedData.users);
          setCoachAnalytics(cachedData.coach);
          setWeekReflections(cachedData.weekReflections ?? []);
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
      // App-wide numbers are admin-only RPCs; a coach's dashboard doesn't
      // show them, so don't call them (they would throw).
      const isAdminRole = effectiveRole === 'admin';

      const summaryData = isAdminRole ? await db.analytics.getSummary() : null;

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

      // Training words for the viewed week, fetched alongside the practice
      // markers; like them, a failure never takes down the dashboard
      const weekTrainingPromise = db.training.weekMarkers(weekStartStr).catch((err) => {
        console.error('[Analytics] Error loading week training:', err);
        return [] as WeekTrainingMarker[];
      });

      // Morning-practice markers for the viewed week; never let a failure
      // here take down the whole dashboard
      let weekReflectionData: WeekReflectionMarker[] = [];
      try {
        weekReflectionData = await db.reflections.adminWeek(weekStartStr);
      } catch (err) {
        console.error('[Analytics] Error loading week reflections:', err);
      }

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
          summary: summaryData,
          users: usersData,
          coach: coachData,
          weekReflections: weekReflectionData,
          weekTraining: weekTrainingData,
        },
        ANALYTICS_CACHE_TTL
      );

      // Update UI silently (data already showing if cached)
      setSummary(summaryData);
      setUserMetrics(usersData);
      setCoachAnalytics(coachData);
      setWeekReflections(weekReflectionData);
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

  // Four switches per client: calories, protein, carbs, fat. The button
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
          const shown = { ...visibilityFromFlags(row), [macro]: visible };
          return {
            ...row,
            show_calories: shown.calories,
            show_protein: shown.protein,
            show_carbs: shown.carbs,
            show_fat: shown.fat,
            macros_hidden: !(shown.calories && shown.protein),
          };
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

  const handleMealPhotosToggle = async (userId: string, currentValue: boolean) => {
    setUpdatingMealPhotos(userId);
    try {
      await db.analytics.setMealPhotosEnabled(userId, !currentValue);

      // Reload analytics and update cache
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error toggling meal photos:', err);
      toast.error('Could not update. Please try again.');
    } finally {
      setUpdatingMealPhotos(null);
    }
  };

  const handleReflectionsToggle = async (userId: string, currentValue: boolean) => {
    setUpdatingReflections(userId);
    try {
      await db.analytics.toggleReflections(userId, !currentValue);

      // Reload analytics and update cache
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error toggling reflections:', err);
    } finally {
      setUpdatingReflections(null);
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

  const handleReminderUpdate = async (userId: string, reminder: string) => {
    setUpdatingReminder(userId);
    try {
      const trimmedReminder = reminder.trim();
      await db.analytics.updateUserReminder(
        userId,
        trimmedReminder === '' ? null : trimmedReminder
      );

      // Update local state optimistically
      setUserMetrics(prev =>
        prev.map(user =>
          user.user_id === userId
            ? { ...user, coach_reminder: trimmedReminder || null }
            : user
        )
      );

      // Reload analytics to sync with server
      await loadAnalytics(true); // Force refresh to clear cache
    } catch (err) {
      console.error('Error updating reminder:', err);
      toast.error('Failed to update reminder');
    } finally {
      setUpdatingReminder(null);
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
    setMealPhotosData(new Map());
    setTrainingData(new Map());
    setWeekStart(newWeekStart);
  };

  const goToCurrentWeek = () => {
    // Clear expanded rows cache when changing weeks
    setExpandedRowsData(new Map());
    setMealPhotosData(new Map());
    setTrainingData(new Map());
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


      // Use admin function to fetch entries for any user. Photos load
      // alongside; a photo hiccup never blocks the food log.
      const [userEntries, userPhotos, userTraining] = await Promise.all([
        db.analytics.getUserFoodEntries(userId, startDate, endDate),
        db.analytics.getUserMealPhotos(userId, startDate, endDate).catch((err) => {
          console.error('[Analytics] Error loading meal photos:', err);
          return [];
        }),
        // Training sits under the food; a hiccup here never blocks the food log
        db.training.getRange(userId, startDate, endDate).catch((err) => {
          console.error('[Analytics] Error loading training:', err);
          return null;
        }),
      ]);
      // Tagged with its week, so a load that lands after a week change never shows
      setTrainingData(prev => new Map(prev).set(userId, { week: startDate, range: userTraining }));
      setMealPhotosData(prev =>
        new Map(prev).set(userId, Object.fromEntries(userPhotos.map(photo => [photo.meal_group_id, photo])))
      );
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

      // Initialize view mode if not set
      if (!expandedRowViewMode.has(userId)) {
        setExpandedRowViewMode(prev => new Map(prev).set(userId, 'table'));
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

  const updateViewMode = async (userId: string, mode: 'table' | 'log' | 'coaching') => {
    setExpandedRowViewMode(prev => new Map(prev).set(userId, mode));

    // If switching to coaching view, load analysis if not cached
    if (mode === 'coaching' && !coachingAnalysisData.has(userId)) {
      await loadCoachingAnalysis(userId);
    }
  };

  const loadCoachingAnalysis = async (userId: string) => {
    setLoadingCoaching(prev => new Set(prev).add(userId));

    try {
      // Get user data from coachAnalytics
      const user = coachAnalytics.find(u => u.user_id === userId);
      if (!user) {
        console.error('[Analytics] User not found in coachAnalytics:', userId);
        return;
      }

      // Get the week's entries for this user
      const weekEnd = addDays(weekStart, 6);
      const startDate = format(weekStart, 'yyyy-MM-dd');
      const endDate = format(weekEnd, 'yyyy-MM-dd');

      const userEntries = await db.analytics.getUserFoodEntries(userId, startDate, endDate);

      // Filter out today's incomplete data to avoid skewing the analysis
      const today = getTodayDate();
      const filteredEntries = userEntries.filter(entry => entry.entry_date !== today);

      // Format entries for AI with timestamps in the CLIENT's local clock
      const clientTimezone = userMetrics.find(u => u.user_id === userId)?.timezone;
      const weekEntries = filteredEntries.map(entry => ({
        date: entry.entry_date,
        time: formatLogTime24(entry.created_at, clientTimezone),
        food: entry.description || entry.name,
        calories: entry.calories,
        protein: entry.protein
      }));

      // Call the Edge Function via API abstraction
      const analysis = await api.analyzeMealCoaching(
        userId,
        weekEntries,
        {
          calories: user.target_calories,
          protein: user.target_protein,
          maintenance: user.maintenance_calories
        }
      );

      // Cache the result
      setCoachingAnalysisData(prev => new Map(prev).set(userId, analysis));
    } catch (err: any) {
      console.error('[Analytics] Error loading coaching analysis:', err);
      toast.error('Failed to load coaching analysis');
    } finally {
      setLoadingCoaching(prev => {
        const newSet = new Set(prev);
        newSet.delete(userId);
        return newSet;
      });
    }
  };

  const handleRefreshCoaching = async (userId: string) => {
    // Clear cache and reload
    setCoachingAnalysisData(prev => {
      const newMap = new Map(prev);
      newMap.delete(userId);
      return newMap;
    });
    await loadCoachingAnalysis(userId);
  };

  if (error) {
    return (
      <div className="flex items-center justify-center h-[calc(100dvh-var(--safe-top))] bg-paper p-12">
        <div className="max-w-md bg-paper-raised rounded-card border border-danger-soft p-6 shadow-card">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-danger flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <div className="flex-1">
              <h3 className="text-sm font-semibold tracking-tight text-ink mb-1">Error Loading Analytics</h3>
              <p className="text-sm text-ink-soft mb-4">{error}</p>
              <Button variant="primary" onClick={() => loadAnalytics(true)}>
                Retry
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Coaches never have the app-wide summary; only admins wait on it
  if (loading || !role || (role === 'admin' && !summary)) {
    return (
      <div className="h-[calc(100dvh-var(--safe-top))] overflow-y-auto bg-paper p-3 md:p-4">
        <div className="max-w-7xl mx-auto">
          {/* Stat tiles skeleton */}
          <div className="grid grid-cols-3 gap-3 mt-4">
            <SkeletonStat />
            <SkeletonStat />
            <SkeletonStat />
          </div>

          {/* Disclosure bars skeleton */}
          <div className="mt-4 bg-paper-raised rounded-card border border-line p-4 shadow-card">
            <Skeleton className="h-4 w-44" />
          </div>
          <div className="mt-4 bg-paper-raised rounded-card border border-line p-4 shadow-card">
            <Skeleton className="h-4 w-44" />
          </div>

          {/* Table skeleton */}
          <div className="mt-4 bg-paper-raised rounded-card border border-line shadow-card p-4">
            <Skeleton className="h-4 w-40 mb-4" />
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

  // One open row's training for a week; a failure shows in the row with Try again
  const loadRowTraining = (userId: string, startDate: string, endDate: string) =>
    db.training
      .getRange(userId, startDate, endDate)
      .then((range) => setTrainingData(prev => new Map(prev).set(userId, { week: startDate, range })))
      .catch((err) => {
        console.error('[Analytics] Error loading training:', err);
        setTrainingData(prev => new Map(prev).set(userId, { week: startDate, range: null }));
      });

  const retryTraining = (userId: string) =>
    loadRowTraining(userId, format(weekStart, 'yyyy-MM-dd'), format(addDays(weekStart, 6), 'yyyy-MM-dd'));

  // Morning-practice marker for a logged day cell. Only clients with the
  // practice switched on get markers; days not yet over get none.
  const reflectionMarkerFor = (
    userId: string,
    dateStr: string
  ): 'view' | 'in_progress' | 'missed' | 'incomplete' | null => {
    const user = userMetrics.find(u => u.user_id === userId);
    if (!user?.reflections_enabled) return null;
    const today = getTodayDate();
    if (dateStr >= today) return null;

    const row = weekReflections.find(r => r.user_id === userId && r.reflection_date === dateStr);
    if (!row) return 'missed'; // logged day, practice on, never opened
    if (row.status === 'completed') return 'view';
    if (row.status === 'incomplete') return 'incomplete';
    if (row.status === 'missed') return 'missed';
    // A live (pending/in_progress) row is only current for yesterday;
    // anything older reads as missed
    return dateStr === addDaysYMD(today, -1) ? 'in_progress' : 'missed';
  };

  // A client's four number switches. Staff views show carbs and fat only
  // for a client who is shown them.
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

  return (
    <div className="h-[calc(100dvh-var(--safe-top))] overflow-y-auto bg-paper p-3 md:p-4">
      <div className="max-w-7xl mx-auto animate-fade-in">
        {/* Sticky frosted header */}
        <div className="sticky top-0 z-30 -mx-3 md:-mx-4 px-4 md:px-6 py-3 bg-paper/85 backdrop-blur-md border-b border-line/70 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-ink">
              {role === 'coach' ? 'Clients' : 'Admin'}
            </h1>
            <p className="text-[11px] text-ink-muted">
              {role === 'coach'
                ? 'Weekly tracking for your assigned clients'
                : 'System-wide metrics and user management'}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="secondary" size="sm" onClick={() => loadAnalytics(true)}>
              Refresh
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

        {/* Stat row */}
        {role === 'admin' && summary && (
          <div className="grid grid-cols-3 gap-3 mt-4">
            <StatTile label="Users" value={summary.totalUsers} />
            <StatTile label="Food Logs" value={summary.totalFoodLogs} />
            <StatTile label="Coach Calls" value={summary.totalCoachCalls} />
          </div>
        )}

        {/* The doorman's inbox: signups awaiting an access grant */}
        {role === 'admin' && (
          <div className="mt-4">
            <PendingAccess
              users={pendingUsers}
              busyUserId={updatingAccess}
              onGrant={(userId) => handleAccessToggle(userId, false)}
              onDelete={(user) => setDeleteTarget(user)}
            />
          </div>
        )}

        {/* Entry codes with limited uses */}
        {role === 'admin' && (
          <div className="mt-4">
            <AccessPasses
              passes={accessPasses}
              busyId={passBusy}
              creating={creatingPass}
              onCreate={handleCreatePass}
              onToggleActive={handleTogglePass}
              onDelete={handleDeletePass}
            />
          </div>
        )}

        {/* The one switch for the food analyser's web search, for everyone */}
        {role === 'admin' && (
          <div className="mt-4">
            <WebSearchSwitch />
          </div>
        )}

        {/* SECTION 1: User Control (Collapsible, admin only) */}
        {role === 'admin' && (
        <div className="mt-4">
          <SectionDisclosure
            title="User Control"
            subtitle="User management"
            open={appAnalyticsOpen}
            onToggle={() => setAppAnalyticsOpen(!appAnalyticsOpen)}
          >
            <div className="space-y-4">
              {/* User Metrics Table */}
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
                viewerRole="admin"
                coaches={coachOptions}
                updatingTier={updatingTier}
                updatingClient={updatingClient}
                updatingReflections={updatingReflections}
                updatingMacroVisibility={updatingMacroVisibility}
                updatingMealPhotos={updatingMealPhotos}
                updatingAccess={updatingAccess}
                updatingCoach={updatingCoach}
                updatingMacros={updatingMacros}
                onTierChange={handleTierChange}
                onClientToggle={handleClientToggle}
                onReflectionsToggle={handleReflectionsToggle}
                onMacroVisibilityToggle={handleMacroVisibilityToggle}
                onMealPhotosToggle={handleMealPhotosToggle}
                onAccessToggle={handleAccessToggle}
                onCoachAssign={handleCoachAssign}
                onDeleteUser={(user) => setDeleteTarget(user)}
                onMacroUpdate={handleMacroUpdate}
              />
            </div>
          </SectionDisclosure>
        </div>
        )}

        {/* SECTION 2: Coach Analytics (Main Section) */}
        <div className="mt-4 bg-paper-raised rounded-card border border-line shadow-card overflow-hidden">
          <div className="p-6 border-b border-line">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-semibold tracking-tight text-ink">Coach Analytics</h2>
                <p className="text-xs text-ink-muted mt-0.5">Detailed nutrition tracking by week</p>
              </div>
            </div>

            {/* Week Selector */}
            <div className="mb-4">
              <WeekSelector
                label={formatWeekRange(weekStart)}
                isCurrentWeek={isCurrentWeek()}
                onPrev={() => navigateWeek(-1)}
                onNext={() => navigateWeek(1)}
                onGoToCurrent={goToCurrentWeek}
              />
            </div>

            {/* User Selector (Collapsible) */}
            <div className="mb-4">
              <UserChips
                users={coachAnalytics}
                flaggedUsers={flaggedUsers}
                selectedUsers={selectedUsers}
                open={userSelectorOpen}
                onToggleOpen={() => setUserSelectorOpen(!userSelectorOpen)}
                onToggleUser={toggleUserSelection}
                onSelectAll={selectAllUsers}
                onClear={deselectAllUsers}
              />
            </div>
          </div>

          {/* Coach Analytics Table */}
          {filteredCoachAnalytics.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm text-ink-muted">No users selected</p>
            </div>
          ) : (
            <CoachTable
              users={filteredCoachAnalytics}
              weekStart={weekStart}
              expandedRows={expandedRows}
              loadingExpanded={loadingExpanded}
              expandedRowsData={expandedRowsData}
              mealPhotosData={mealPhotosData}
              expandedRowViewMode={expandedRowViewMode}
              coachingAnalysisData={coachingAnalysisData}
              loadingCoaching={loadingCoaching}
              onToggleExpand={toggleExpand}
              onUpdateViewMode={updateViewMode}
              onRefreshCoaching={handleRefreshCoaching}
              getTimezone={(userId) => userMetrics.find(u => u.user_id === userId)?.timezone}
              getMacroVisibility={macroVisibilityFor}
              onOpenCookbooks={(userId, email) => setCookbookUser({ id: userId, email })}
              getReflectionMarker={reflectionMarkerFor}
              onViewReflection={(userId, email, dateStr) =>
                setReflectionsUser({ id: userId, email, focusDate: dateStr })
              }
              onOpenReflections={(userId, email) => setReflectionsUser({ id: userId, email })}
              getTrainingMarker={trainingMarkerFor}
              trainingData={trainingData}
              onOpenTraining={(userId, email) => setTrainingUser({ id: userId, email })}
              onRetryTraining={retryTraining}
            />
          )}
        </div>

        {/* Training library: exercises, workouts and programs for every client */}
        <div className="mt-4">
          <TrainingLibraryCard onOpen={() => setLibraryOpen(true)} refreshKey={libraryKey} />
        </div>

        {/* Coach view: a slim client table for macros + practice management */}
        {role === 'coach' && (
          <div className="mt-4">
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
              viewerRole="coach"
              coaches={[]}
              updatingTier={updatingTier}
              updatingClient={updatingClient}
              updatingReflections={updatingReflections}
              updatingMacroVisibility={updatingMacroVisibility}
              updatingMealPhotos={updatingMealPhotos}
              updatingAccess={updatingAccess}
              updatingCoach={updatingCoach}
              updatingMacros={updatingMacros}
              onTierChange={handleTierChange}
              onClientToggle={handleClientToggle}
              onReflectionsToggle={handleReflectionsToggle}
              onMacroVisibilityToggle={handleMacroVisibilityToggle}
              onMealPhotosToggle={handleMealPhotosToggle}
              onAccessToggle={handleAccessToggle}
              onCoachAssign={handleCoachAssign}
              onDeleteUser={(user) => setDeleteTarget(user)}
              onMacroUpdate={handleMacroUpdate}
            />
          </div>
        )}
      </div>

      {cookbookUser && (
        <CookbookPanel
          userId={cookbookUser.id}
          email={cookbookUser.email}
          fullName={userMetrics.find(u => u.user_id === cookbookUser.id)?.full_name ?? null}
          clientVisibility={macroVisibilityFor(cookbookUser.id)}
          onClose={() => setCookbookUser(null)}
        />
      )}

      {reflectionsUser && (
        <ReflectionsPanel
          userId={reflectionsUser.id}
          email={reflectionsUser.email}
          fullName={userMetrics.find(u => u.user_id === reflectionsUser.id)?.full_name ?? null}
          focusDate={reflectionsUser.focusDate ?? null}
          onClose={() => setReflectionsUser(null)}
        />
      )}

      {trainingUser && (
        <ClientTrainingPanel
          userId={trainingUser.id}
          email={trainingUser.email}
          fullName={userMetrics.find(u => u.user_id === trainingUser.id)?.full_name ?? null}
          onClose={() => setTrainingUser(null)}
          onChanged={refreshTraining}
        />
      )}

      {libraryOpen && role && viewer && (
        <TrainingLibraryPanel
          role={role}
          viewerId={viewer.id}
          clients={coachAnalytics
            .map(u => ({ id: u.user_id, name: u.full_name ?? u.email }))
            .sort((a, b) => a.name.localeCompare(b.name))}
          onClose={() => {
            setLibraryOpen(false);
            setLibraryKey(k => k + 1);
          }}
          onAssigned={refreshTraining}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Delete ${deleteTarget?.full_name ?? deleteTarget?.email ?? ''}?`}
        message="This permanently deletes the account and every log, meal, cookbook and reflection attached to it. There is no undo."
        confirmLabel={deleting ? 'Deleting…' : 'Delete forever'}
        destructive
        onConfirm={handleDeleteUser}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
}
