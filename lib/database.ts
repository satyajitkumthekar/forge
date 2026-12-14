/**
 * Database Layer - Supabase Operations
 * ABSTRACTION: All Supabase database calls go through here
 * Components should NEVER call Supabase directly!
 */

import { supabase } from './supabase';
import { trainingDb } from './db-training';
import { weightDb } from './db-weight';
import { progressPhotosDb } from './db-progress-photos';
import { cookbookPdfDb } from './db-cookbook-pdf';
import type {
  FoodEntry,
  UserSettings,
  RateLimitStatus,
  UserPositionInfo,
  UserMetric,
  CoachAnalyticsRow,
  Meal,
  MealPhoto,
  AccessPass,
  MacroKey,
  MacroVisibility,
} from '../types';

/** Input shape for meal items and batch entry inserts */
export interface FoodItemInput {
  name: string;
  calories: number;
  protein: number;
  /** Grams; null or absent = unknown, stored as NULL (never zero) */
  carbs?: number | null;
  fat?: number | null;
  description?: string | null;
}

import { appToday, formatYMD } from '../utils/date';

// Canonical local-time date helpers (see utils/date.ts); UTC toISOString
// shifted the day for users west of Greenwich.
const getAppDate = appToday;
const formatDateToString = formatYMD;

const MEAL_PHOTO_BUCKET = 'meal-photos';
/** Photos are purged after this many days; anything older is never shown */
export const MEAL_PHOTO_KEEP_DAYS = 7;
const MEAL_PHOTO_URL_SECONDS = 60 * 60;

const isFreshPhoto = (row: { created_at: string }) =>
  Date.now() - new Date(row.created_at).getTime() < MEAL_PHOTO_KEEP_DAYS * 24 * 60 * 60 * 1000;

/** Signs every photo in one call; rows whose file is gone are dropped */
async function withSignedUrls(rows: Omit<MealPhoto, 'url'>[]): Promise<MealPhoto[]> {
  const fresh = rows.filter(isFreshPhoto);
  if (fresh.length === 0) return [];
  const { data, error } = await supabase.storage
    .from(MEAL_PHOTO_BUCKET)
    .createSignedUrls(fresh.map((row) => row.path), MEAL_PHOTO_URL_SECONDS);
  if (error) throw error;
  const urls = new Map((data || []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
  return fresh.flatMap((row) => {
    const url = urls.get(row.path);
    return url ? [{ ...row, url }] : [];
  });
}

export const db = {
  // ============================================
  // FOOD ENTRIES
  // ============================================
  food: {
    /**
     * Get food entries for a specific date
     */
    getByDate: async (date: string): Promise<FoodEntry[]> => {
      const { data, error } = await supabase
        .from('food_entries')
        .select('*')
        .eq('entry_date', date)
        .order('created_at', { ascending: true });

      if (error) throw error;
      return data || [];
    },

    /**
     * Get food entries for a date range
     */
    getRange: async (startDate: string, endDate: string): Promise<FoodEntry[]> => {
      const { data, error } = await supabase
        .from('food_entries')
        .select('*')
        .gte('entry_date', startDate)
        .lte('entry_date', endDate)
        .order('created_at', { ascending: true });

      if (error) throw error;
      return data || [];
    },

    /**
     * Add a new food entry
     */
    add: async (
      date: string,
      entry: Omit<FoodEntry, 'id' | 'entry_date' | 'created_at' | 'user_id'> & { created_at?: string }
    ): Promise<FoodEntry> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('food_entries')
        .insert({
          entry_date: date,
          user_id: user.id,
          ...entry,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },

    /**
     * Batch-insert entries for a date. When mealId is set (adding a saved
     * meal), every row is stamped so Quick Add can collapse them into one
     * meal chip. Entries remain individual rows — editable/deletable alone.
     * mealGroupId puts them all in one meal segment; when omitted, the DB
     * trigger assigns one by the 60-minute rule.
     */
    addMany: async (
      date: string,
      items: FoodItemInput[],
      mealId?: string,
      group?: { mealGroupId: string; createdAt?: string }
    ): Promise<FoodEntry[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const rows = items.map((item) => ({
        entry_date: date,
        user_id: user.id,
        name: item.name,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs ?? null,
        fat: item.fat ?? null,
        description: item.description ?? null,
        meal_id: mealId ?? null,
        ...(group ? { meal_group_id: group.mealGroupId } : {}),
        ...(group?.createdAt ? { created_at: group.createdAt } : {}),
      }));

      const { data, error } = await supabase
        .from('food_entries')
        .insert(rows)
        .select();

      if (error) throw error;
      return data || [];
    },

    /**
     * Insert the foods of one analysed plate as separate rows in one meal
     * segment. One statement, so they all save or none do. Rows are stamped
     * a millisecond apart, which keeps them in the order of the plate.
     * Each row's note of how it was worked out goes along when it has one.
     */
    addPlate: async (
      date: string,
      foods: Array<Omit<FoodEntry, 'id' | 'entry_date' | 'created_at' | 'user_id'>>,
      group: { mealGroupId: string | null; createdAt: string }
    ): Promise<FoodEntry[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const startedAt = new Date(group.createdAt).getTime();
      const rows = foods.map((food, index) => ({
        entry_date: date,
        user_id: user.id,
        name: food.name,
        calories: food.calories,
        protein: food.protein,
        carbs: food.carbs ?? null,
        fat: food.fat ?? null,
        description: food.description ?? null,
        analysis: food.analysis ?? null,
        ...(group.mealGroupId ? { meal_group_id: group.mealGroupId } : {}),
        created_at: new Date(startedAt + index).toISOString(),
      }));

      const { data, error } = await supabase
        .from('food_entries')
        .insert(rows)
        .select();

      if (error) throw error;
      return (data || []).sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
    },

    /**
     * Delete a food entry
     */
    delete: async (id: string): Promise<void> => {
      const { error } = await supabase
        .from('food_entries')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
  },

  // ============================================
  // MEAL PHOTOS (one picture per meal segment, kept 7 days)
  // ============================================
  mealPhotos: {
    /**
     * The day's meal photos with signed URLs
     */
    listForDate: async (date: string): Promise<MealPhoto[]> => {
      const { data, error } = await supabase
        .from('meal_photos')
        .select('*')
        .eq('entry_date', date);

      if (error) throw error;
      return withSignedUrls(data || []);
    },

    /**
     * Add or replace a meal's photo. Replacing restarts its 7 days.
     */
    upload: async (mealGroupId: string, date: string, photo: Blob): Promise<MealPhoto> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const path = `${user.id}/${mealGroupId}.jpg`;
      const { error: uploadError } = await supabase.storage
        .from(MEAL_PHOTO_BUCKET)
        .upload(path, photo, { contentType: 'image/jpeg', upsert: true });
      if (uploadError) throw uploadError;

      const { data, error } = await supabase
        .from('meal_photos')
        .upsert({
          meal_group_id: mealGroupId,
          user_id: user.id,
          entry_date: date,
          path,
          created_at: new Date().toISOString(),
        })
        .select()
        .single();
      if (error) throw error;

      const [signed] = await withSignedUrls([data]);
      if (!signed) throw new Error('Photo uploaded but could not be loaded');
      return signed;
    },

    /**
     * Remove a meal's photo (file and row)
     */
    remove: async (photo: Pick<MealPhoto, 'meal_group_id' | 'path'>): Promise<void> => {
      const { error: removeError } = await supabase.storage.from(MEAL_PHOTO_BUCKET).remove([photo.path]);
      if (removeError) throw removeError;

      const { error } = await supabase
        .from('meal_photos')
        .delete()
        .eq('meal_group_id', photo.meal_group_id);
      if (error) throw error;
    },
  },

  // ============================================
  // MEALS (saved groups of food items)
  // ============================================
  meals: {
    /**
     * Get all of the user's meals with their items (items in position order)
     */
    list: async (): Promise<Meal[]> => {
      const { data, error } = await supabase
        .from('meals')
        .select('*, items:meal_items(*)')
        .order('created_at', { ascending: false })
        .order('position', { referencedTable: 'meal_items', ascending: true });

      if (error) throw error;
      return (data as Meal[]) || [];
    },

    /**
     * Create a meal from a list of items
     */
    create: async (name: string, items: FoodItemInput[]): Promise<Meal> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data: meal, error } = await supabase
        .from('meals')
        .insert({ user_id: user.id, name })
        .select()
        .single();

      if (error) throw error;

      const { data: mealItems, error: itemsError } = await supabase
        .from('meal_items')
        .insert(items.map((item, index) => ({
          meal_id: meal.id,
          user_id: user.id,
          name: item.name,
          calories: item.calories,
          protein: item.protein,
          carbs: item.carbs ?? null,
          fat: item.fat ?? null,
          description: item.description ?? null,
          position: index,
        })))
        .select();

      if (itemsError) {
        // Don't leave an empty meal behind if items failed to insert
        await supabase.from('meals').delete().eq('id', meal.id);
        throw itemsError;
      }

      return { ...meal, items: mealItems || [] };
    },

    /**
     * Update a meal's name and replace its items.
     * Past logged entries keep their snapshot; only future adds change.
     */
    update: async (id: string, name: string, items: FoodItemInput[]): Promise<Meal> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data: meal, error } = await supabase
        .from('meals')
        .update({ name })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      const { error: deleteError } = await supabase
        .from('meal_items')
        .delete()
        .eq('meal_id', id);

      if (deleteError) throw deleteError;

      const { data: mealItems, error: itemsError } = await supabase
        .from('meal_items')
        .insert(items.map((item, index) => ({
          meal_id: id,
          user_id: user.id,
          name: item.name,
          calories: item.calories,
          protein: item.protein,
          carbs: item.carbs ?? null,
          fat: item.fat ?? null,
          description: item.description ?? null,
          position: index,
        })))
        .select();

      if (itemsError) throw itemsError;

      return { ...meal, items: mealItems || [] };
    },

    /**
     * Delete a meal. Logged history is preserved: food_entries.meal_id
     * nulls out via ON DELETE SET NULL.
     */
    remove: async (id: string): Promise<void> => {
      const { error } = await supabase
        .from('meals')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
  },

  // ============================================
  // USER SETTINGS
  // ============================================
  settings: {
    /**
     * Get user settings
     */
    get: async (): Promise<UserSettings> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_settings')
        .select('*')
        .eq('user_id', user.id)
        .single();

      if (error) {
        // If no settings exist, return defaults
        return {
          id: '',
          user_id: user.id,
          target_calories: 2000,
          maintenance_calories: 2000,
          target_protein: 150,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
      }

      return data;
    },

    /**
     * Update user settings
     */
    update: async (settings: Partial<UserSettings>): Promise<UserSettings> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_settings')
        .upsert({
          user_id: user.id,
          ...settings,
          updated_at: new Date().toISOString(),
        }, {
          onConflict: 'user_id',
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
  },

  // ============================================
  // RATE LIMITING
  // ============================================
  rateLimit: {
    /**
     * Check if user has remaining API calls.
     * Returns false when the limit is hit (callers show a friendly message);
     * throws only on auth/RPC errors.
     */
    checkFood: async (): Promise<boolean> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .rpc('check_and_increment_rate_limit', { user_uuid: user.id });

      if (error) throw error;
      return Boolean(data);
    },

    /**
     * Check if user has remaining coach calls.
     * Returns false when the limit is hit; throws only on auth/RPC errors.
     */
    checkCoach: async (): Promise<boolean> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .rpc('check_and_increment_coach_limit', { user_uuid: user.id });

      if (error) throw error;
      return Boolean(data);
    },

    /**
     * Get rate limit status
     */
    getStatus: async (): Promise<RateLimitStatus> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .rpc('get_rate_limit_status', { user_uuid: user.id });

      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Rate limit status unavailable');
      return data[0];
    },
  },

  // ============================================
  // USER ACCESS
  // ============================================
  access: {
    /**
     * Check if user has access (waitlist system)
     */
    check: async (): Promise<boolean> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .rpc('check_user_access', { user_uuid: user.id });

      if (error) throw error;
      return data;
    },

    /**
     * Update last active timestamp
     */
    updateLastActive: async (): Promise<void> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      await supabase
        .rpc('update_last_active', { user_uuid: user.id });
    },

    /**
     * Get user's position in waitlist
     */
    getUserPosition: async (): Promise<UserPositionInfo> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .rpc('get_user_position_info', { user_uuid: user.id });

      if (error) throw error;
      // Function returns array with one row
      if (!data || data.length === 0) {
        throw new Error('No position info found');
      }

      return {
        rank: data[0].rank,
        totalUsers: data[0].total_users,
        maxAllowed: data[0].max_allowed,
        hasAccess: data[0].has_access
      };
    },

    /**
     * Try an access code from the holding screen. True = the caller now
     * has access; false covers invalid, switched-off and used-up codes
     * alike (no probing which codes exist).
     */
    redeemPass: async (code: string): Promise<boolean> => {
      const { data, error } = await supabase
        .rpc('redeem_access_pass', { p_code: code });

      if (error) throw error;
      return Boolean(data);
    },

    /**
     * Get the signed-in user's full name (null = never provided; the
     * required NamePrompt fires until it exists)
     */
    getFullName: async (): Promise<string | null> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_profiles')
        .select('full_name')
        .eq('user_id', user.id)
        .single();

      if (error) throw error;
      return data?.full_name || null;
    },

    /**
     * Save the signed-in user's full name (self-scoped server function —
     * users cannot update their profile row directly)
     */
    setFullName: async (name: string): Promise<void> => {
      const { error } = await supabase
        .rpc('set_my_full_name', { p_name: name });

      if (error) throw error;
    },

    /**
     * Get coach reminder for current user
     */
    getReminder: async (): Promise<string | null> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_profiles')
        .select('coach_reminder')
        .eq('user_id', user.id)
        .single();

      if (error) return null;
      return data?.coach_reminder || null;
    },

    /**
     * Which of the four numbers (calories, protein, carbs, fat) staff let
     * this user see. Throws on failure so callers keep the last known value
     * instead of flashing numbers on a network blip.
     */
    getMacroVisibility: async (): Promise<MacroVisibility> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_profiles')
        .select('show_calories, show_protein, show_carbs, show_fat')
        .eq('user_id', user.id)
        .single();

      if (error) throw error;
      // Calories and protein show unless switched off; carbs and fat stay
      // hidden unless switched on
      return {
        calories: data?.show_calories !== false,
        protein: data?.show_protein !== false,
        carbs: data?.show_carbs === true,
        fat: data?.show_fat === true,
      };
    },

    /**
     * Whether staff have switched on meal photos for the signed-in client
     */
    getMealPhotosEnabled: async (): Promise<boolean> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_profiles')
        .select('meal_photos_enabled')
        .eq('user_id', user.id)
        .single();

      if (error) throw error;
      return data?.meal_photos_enabled === true;
    },

    /**
     * Whether the owner shows the Program part (training) to the signed-in
     * client. Off by default.
     */
    getProgramEnabled: async (): Promise<boolean> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_profiles')
        .select('program_enabled')
        .eq('user_id', user.id)
        .single();

      if (error) throw error;
      return data?.program_enabled === true;
    },
  },

  // ============================================
  // FEEDBACK
  // ============================================
  feedback: {
    /**
     * Submit user feedback
     */
    submit: async (rating: number, type: string, message: string): Promise<void> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { error } = await supabase
        .from('user_feedback')
        .insert({
          user_id: user.id,
          rating,
          feedback_type: type,
          message,
        });

      if (error) throw error;
    },

    /**
     * Get user's feedback history
     */
    getHistory: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data, error } = await supabase
        .from('user_feedback')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data || [];
    },

    /**
     * Get today's feedback count
     */
    getTodayCount: async (): Promise<number> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const today = getAppDate();

      const { count, error } = await supabase
        .from('user_feedback')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .gte('created_at', today + 'T00:00:00')
        .lte('created_at', today + 'T23:59:59');

      if (error) throw error;
      return count || 0;
    },
  },

  // ============================================
  // ANALYTICS (Admin only)
  // ============================================
  analytics: {
    /**
     * Get food entries for any user (admin only - bypasses RLS)
     */
    getUserFoodEntries: async (userId: string, startDate: string, endDate: string): Promise<FoodEntry[]> => {
      const { data, error } = await supabase
        .rpc('admin_get_user_food_entries', {
          target_user_id: userId,
          start_date: startDate,
          end_date: endDate
        });

      if (error) throw error;
      return data || [];
    },

    /**
     * A client's meal photos for a date range (staff only), with signed URLs
     */
    getUserMealPhotos: async (userId: string, startDate: string, endDate: string): Promise<MealPhoto[]> => {
      const { data, error } = await supabase.rpc('admin_get_meal_photos', {
        target_user_id: userId,
        start_date: startDate,
        end_date: endDate,
      });

      if (error) throw error;
      return withSignedUrls(data || []);
    },

    /**
     * Get user metrics (admin only)
     */
    getUserMetrics: async (): Promise<UserMetric[]> => {
      // The Program switch is a field on the profile, read alongside. An
      // admin can read every profile; a coach reads only their own and has
      // no switch to show.
      const [metrics, switches] = await Promise.all([
        supabase.rpc('get_user_metrics'),
        supabase.from('user_profiles').select('user_id, program_enabled'),
      ]);

      if (metrics.error) throw metrics.error;
      if (switches.error) throw switches.error;

      const shown = new Set(
        (switches.data ?? []).filter((row) => row.program_enabled === true).map((row) => row.user_id)
      );
      return ((metrics.data ?? []) as UserMetric[]).map((row) => ({
        ...row,
        program_enabled: shown.has(row.user_id),
      }));
    },

    /**
     * Update user's account tier
     */
    updateUserTier: async (userId: string, tier: 'basic' | 'pro' | 'admin' | 'coach'): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_update_user_tier', {
          target_user_id: userId,
          new_tier: tier,
        });

      if (error) throw error;
    },

    /**
     * Toggle user's client flag
     */
    toggleClientFlag: async (userId: string, isClient: boolean): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_toggle_client_flag', {
          target_user_id: userId,
          new_client_value: isClient,
        });

      if (error) throw error;
    },

    /**
     * Assign a client to a coach (admin only). Null unassigns; the server
     * validates the assignee holds the coach tier.
     */
    assignCoach: async (userId: string, coachId: string | null): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_assign_coach', {
          target_user_id: userId,
          coach_user_id: coachId,
        });

      if (error) throw error;
    },

    /**
     * Grant or revoke app access (the doorman toggle). Revoking sends the
     * user to the holding screen on their next app open.
     */
    setAccess: async (userId: string, granted: boolean): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_set_access', {
          target_user_id: userId,
          new_access_value: granted,
        });

      if (error) throw error;
    },

    /**
     * Permanently delete a user's account and all their data (cascades
     * through every table). Refuses self and other admins server-side.
     */
    deleteUser: async (userId: string): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_delete_user', { target_user_id: userId });

      if (error) throw error;
    },

    /**
     * Show or hide one of the four numbers (calories, protein, carbs, fat)
     * in a client's app (staff only)
     */
    setMacroVisibility: async (userId: string, macro: MacroKey, visible: boolean): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_set_macro_visibility', {
          target_user_id: userId,
          macro,
          visible,
        });

      if (error) throw error;
    },

    /**
     * Switch meal photos on or off for a client (staff only)
     */
    setMealPhotosEnabled: async (userId: string, enabled: boolean): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_set_meal_photos_enabled', {
          target_user_id: userId,
          new_enabled_value: enabled,
        });

      if (error) throw error;
    },

    /**
     * Show or hide the Program part (training) for one client (admin only).
     * Only an admin may change a profile, so anyone else changes no row:
     * that counts as a failure here, never a silent nothing.
     */
    setProgramEnabled: async (userId: string, enabled: boolean): Promise<void> => {
      const { data, error } = await supabase
        .from('user_profiles')
        .update({ program_enabled: enabled })
        .eq('user_id', userId)
        .select('user_id');

      if (error) throw error;
      if (!data || data.length !== 1) throw new Error('The Program switch was not saved');
    },

    /**
     * Update user's coach reminder (admin only)
     */
    updateUserReminder: async (userId: string, reminder: string | null): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_update_user_reminder', {
          target_user_id: userId,
          reminder_message: reminder,
        });

      if (error) throw error;
    },

    /**
     * Update user's macro targets (admin only)
     */
    updateUserMacros: async (
      userId: string,
      maintenanceCalories: number,
      targetCalories: number,
      targetProtein: number
    ): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_update_user_macros', {
          target_user_id: userId,
          maintenance_cal: maintenanceCalories,
          target_cal: targetCalories,
          target_pro: targetProtein,
        });

      if (error) throw error;
    },

    /**
     * Get daily active users (legacy - kept for compatibility)
     */
    getDailyActiveUsers: async (daysBack: number = 30) => {
      const { data, error } = await supabase
        .rpc('get_daily_active_users', { days_back: daysBack });

      if (error) throw error;
      return data;
    },

    /**
     * Get coach analytics - detailed nutrition tracking for all users
     * @param weekStartDate - Monday date in YYYY-MM-DD format (optional, defaults to current week)
     */
    getCoachAnalytics: async (weekStartDate?: string): Promise<CoachAnalyticsRow[]> => {
      // Pass today's date to match dashboard calculations
      const today = getAppDate();

      const { data, error } = await supabase
        .rpc('get_coach_analytics', {
          week_start_date: weekStartDate || null,
          today_date: today
        });

      if (error) throw error;
      // The RPC orders by email; sort by what the UI displays (name, email
      // for the nameless) so the user chips and coach table read A to Z
      return (data || []).sort((a: CoachAnalyticsRow, b: CoachAnalyticsRow) =>
        (a.full_name ?? a.email).localeCompare(b.full_name ?? b.email, undefined, {
          sensitivity: 'base',
        })
      );
    },
  },

  // ============================================
  // ADMIN CONTROLS
  // ============================================
  admin: {
    /**
     * Get max allowed users setting
     */
    getMaxAllowedUsers: async (): Promise<number> => {
      const { data, error } = await supabase
        .rpc('get_max_allowed_users');

      if (error) throw error;
      return data;
    },

    /**
     * Update max allowed users setting - direct table update
     */
    updateMaxAllowedUsers: async (maxUsers: number): Promise<void> => {
      const { error } = await supabase
        .from('system_settings')
        .update({ max_allowed_users: maxUsers })
        .eq('id', 1);

      if (error) throw error;
    },

    /**
     * Whether the food analyser looks brands, packaged foods and chain
     * dishes up online, for everyone (system_settings.food_web_search)
     */
    getFoodWebSearch: async (): Promise<boolean> => {
      const { data, error } = await supabase
        .from('system_settings')
        .select('food_web_search')
        .eq('id', 1)
        .single();

      if (error) throw error;
      return data?.food_web_search !== false;
    },

    /**
     * Turns the food analyser's web search on or off for everyone, and
     * returns what is now saved. Only admins can: for anyone else the
     * database's update rule changes no row, which is reported as an error.
     */
    setFoodWebSearch: async (enabled: boolean): Promise<boolean> => {
      const { data, error } = await supabase
        .from('system_settings')
        .update({ food_web_search: enabled, updated_at: new Date().toISOString() })
        .eq('id', 1)
        .select('food_web_search');

      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Only admins can change this setting.');
      return data[0].food_web_search !== false;
    },

    /**
     * Get total number of users with access
     */
    getTotalActiveUsers: async (): Promise<number> => {
      const { data, error } = await supabase
        .rpc('get_total_active_users');

      if (error) throw error;
      return data;
    },

    // ---- Access passes: entry codes with limited uses ----

    listPasses: async (): Promise<AccessPass[]> => {
      const { data, error } = await supabase.rpc('get_access_passes');

      if (error) throw error;
      return data || [];
    },

    createPass: async (code: string, maxUses: number): Promise<AccessPass> => {
      const { data, error } = await supabase
        .rpc('admin_create_access_pass', { p_code: code, p_max_uses: maxUses });

      if (error) throw error;
      return (data as AccessPass[])[0];
    },

    setPassActive: async (id: string, active: boolean): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_set_pass_active', { p_id: id, p_active: active });

      if (error) throw error;
    },

    deletePass: async (id: string): Promise<void> => {
      const { error } = await supabase
        .rpc('admin_delete_access_pass', { p_id: id });

      if (error) throw error;
    },
  },

  // ============================================
  // TRAINING (lib/db-training.ts)
  // ============================================
  training: trainingDb,

  // ============================================
  // WEIGH-INS (lib/db-weight.ts)
  // ============================================
  weight: weightDb,
  progressPhotos: progressPhotosDb,

  // ============================================
  // COOKBOOK PDFS (lib/db-cookbook-pdf.ts)
  // ============================================
  cookbookPdfs: cookbookPdfDb,
};

// Helper functions for date formatting
export const formatDate = formatDateToString;
export const getTodayDate = getAppDate;
