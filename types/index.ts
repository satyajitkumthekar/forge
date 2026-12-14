// Type Definitions for Food Tracker

/** The four numbers the app knows about a food */
export type MacroKey = 'calories' | 'protein' | 'carbs' | 'fat';

/** Which of the four numbers staff let a client see (see utils/macros.ts) */
export type MacroVisibility = Record<MacroKey, boolean>;

/**
 * How an AI-analysed food's numbers were worked out. Display only: nothing
 * is calculated from it. Absent on shortcuts and on food logged before the
 * analyser listed foods one by one (see utils/plate.ts).
 */
export interface FoodAnalysis {
  v: 1;
  /** "1 katori, about 180 g" */
  portion?: string;
  /** What had to be assumed, in plain words */
  assumed?: string;
  /** 'client' when the client typed the calories or protein themselves,
   *  'label' when they came from a label looked up online */
  from?: 'client' | 'label' | 'estimate';
  /** What the client typed for the whole log this food came from */
  typed?: string;
}

export interface FoodEntry {
  id: string;
  entry_date: string;
  name: string;
  calories: number;
  protein: number;
  /** Grams. null = unknown (logged before the app tracked it, or the
   *  estimate failed), which is never the same as zero */
  carbs?: number | null;
  fat?: number | null;
  image_data?: string;
  description?: string;
  created_at: string;
  user_id: string;
  /** Set when the entry was logged via a saved meal (see Meal) */
  meal_id?: string | null;
  /** The sitting this entry belongs to ("Meal 1, 2, 3"); see utils/meal-groups.ts */
  meal_group_id?: string | null;
  /** How the numbers were worked out, for foods the AI analysed */
  analysis?: FoodAnalysis | null;
}

/** One picture per meal segment, kept 7 days, for the coach to see
 *  (display only; see supabase/migrations/20261020_meal_photos.sql) */
export interface MealPhoto {
  meal_group_id: string;
  user_id: string;
  entry_date: string;
  path: string;
  created_at: string;
  /** Short-lived signed URL, filled in by the db layer */
  url: string;
}

export interface MealItem {
  id: string;
  meal_id: string;
  name: string;
  calories: number;
  protein: number;
  /** Grams; null = unknown (see FoodEntry) */
  carbs?: number | null;
  fat?: number | null;
  description?: string | null;
  position: number;
}

export interface Meal {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  items: MealItem[];
  /** Coach-prescribed meal baked from an anchor cookbook (client read-only) */
  is_anchor?: boolean;
  cookbook_id?: string | null;
  /** Recipe order within its cookbook; 0 for personal meals */
  position?: number;
}

/** An entry code with limited uses, redeemable from the holding screen */
export interface AccessPass {
  id: string;
  code: string;
  max_uses: number;
  uses_remaining: number;
  active: boolean;
  created_at: string;
}

export interface UserSettings {
  id: string;
  user_id: string;
  target_calories: number;
  maintenance_calories: number;
  target_protein: number;
  created_at: string;
  updated_at: string;
  /** IANA timezone captured silently from the client's device */
  timezone?: string | null;
}

export interface User {
  id: string;
  email: string;
  created_at: string;
}

export interface RateLimitStatus {
  calls_used: number;
  calls_limit: number;
  coach_calls_used: number;
  coach_calls_limit: number;
  resets_at: string;
  account_type: 'basic' | 'pro' | 'admin' | 'coach';
}

export interface WeeklyStats {
  dailyData: DayData[];
  averages: {
    calories: number;
    protein: number;
  };
  deficit: {
    daily: number;
    weekly: number;
  };
  daysLogged: number;
}

export interface DayData {
  date: string;
  calories: number;
  protein: number;
  entries: FoodEntry[];
}

export interface FrequentItem extends Omit<FoodEntry, 'id' | 'entry_date' | 'created_at' | 'user_id'> {
  count: number;
  /** 'meal' chips re-add a whole saved meal; 'item' (default) a single food */
  type?: 'item' | 'meal';
  mealId?: string;
  itemCount?: number;
}

export type AccountType = 'basic' | 'pro' | 'admin' | 'coach';

export interface UserPositionInfo {
  rank: number;
  totalUsers: number;
  maxAllowed: number;
  hasAccess: boolean;
}

export interface UserMetric {
  user_id: string;
  email: string;
  full_name: string | null;
  user_rank: number;
  account_type: AccountType;
  food_logs_count: number;
  last_active: string | null;
  client: boolean;
  maintenance_calories: number;
  target_calories: number;
  target_protein: number;
  coach_reminder: string | null;
  timezone?: string | null;
  /** Older single switch; equals NOT (show_calories AND show_protein) */
  macros_hidden?: boolean;
  /** The four numbers staff let this client see (defaults: on, on, off, off) */
  show_calories?: boolean;
  show_protein?: boolean;
  show_carbs?: boolean;
  show_fat?: boolean;
  /** Staff have switched on meal photos for this client */
  meal_photos_enabled?: boolean;
  /** The owner shows the Program part (training) to this client */
  program_enabled?: boolean;
  access_granted: boolean;
  signed_up_at: string | null;
  /** The coach this client is assigned to; null = the admin's own client */
  coach_id: string | null;
}

export interface DailyNutrition {
  calories: number;
  protein: number;
}

export interface CoachAnalyticsRow {
  user_id: string;
  email: string;
  full_name: string | null;
  target_calories: number;
  target_protein: number;
  maintenance_calories: number;
  d1_calories: number;
  d1_protein: number;
  d2_calories: number;
  d2_protein: number;
  d3_calories: number;
  d3_protein: number;
  d4_calories: number;
  d4_protein: number;
  d5_calories: number;
  d5_protein: number;
  d6_calories: number;
  d6_protein: number;
  d7_calories: number;
  d7_protein: number;
  avg_calories: number;
  avg_protein: number;
  daily_deficit: number;
  weekly_deficit: number;
  days_logged: number;
}
