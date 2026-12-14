/**
 * Weigh-ins, exposed as `db.weight` (lib/database.ts).
 * ABSTRACTION: screens never call Supabase directly.
 *
 * One weigh-in per client per day, in kg. Clients write their own rows;
 * staff read every client they look after through weight_trends(). The rules
 * live in supabase/migrations/20261210_weight_and_cookbook_pdfs.sql.
 *
 * Also the unit (kg or lbs) each person sees weights in: a field on their
 * account that they set themself and their staff can read
 * (supabase/migrations/20261219_weight_unit_on_the_account.sql).
 *
 * Every call throws on failure; callers show the error (no hidden retries).
 */

import { supabase } from './supabase';
import { normalise, type WeighIn } from '../utils/weight';
import { isWeightUnit, type WeightUnit } from '../utils/units';

export interface WeightTrend {
  userId: string;
  /** Weigh-ins since the date asked for, oldest first (may be empty) */
  points: WeighIn[];
  /** Their latest weigh-in ever */
  latest: WeighIn;
}

async function signedInId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error('Not signed in');
  return id;
}

type Row = { log_date: string; weight_kg: number | string };

export const weightDb = {
  /** The signed-in person's weigh-ins from `from` onwards, oldest first */
  mine: async (from: string): Promise<WeighIn[]> => {
    const userId = await signedInId();
    const { data, error } = await supabase
      .from('weight_logs')
      .select('log_date, weight_kg')
      .eq('user_id', userId)
      .gte('log_date', from)
      .order('log_date', { ascending: true });
    if (error) throw error;
    return normalise(((data ?? []) as Row[]).map((r) => ({ date: r.log_date, kg: r.weight_kg })));
  },

  /** Save the day's weigh-in; saving again replaces it */
  save: async (date: string, kg: number): Promise<void> => {
    const userId = await signedInId();
    const { error } = await supabase
      .from('weight_logs')
      .upsert({ user_id: userId, log_date: date, weight_kg: kg }, { onConflict: 'user_id,log_date' });
    if (error) throw error;
  },

  remove: async (date: string): Promise<void> => {
    const userId = await signedInId();
    const { error } = await supabase.from('weight_logs').delete().eq('user_id', userId).eq('log_date', date);
    if (error) throw error;
  },

  /** Staff: for each client who has weighed in, their weigh-ins since `from` and their latest */
  trends: async (userIds: string[], from: string): Promise<Map<string, WeightTrend>> => {
    const out = new Map<string, WeightTrend>();
    if (userIds.length === 0) return out;
    const { data, error } = await supabase.rpc('weight_trends', { p_user_ids: userIds, p_from: from });
    if (error) throw error;
    type Point = { date: string; kg: number | string };
    for (const row of (data ?? []) as Array<{ user_id: string; points: Point[] | null; latest: Point | null }>) {
      if (!row.latest) continue;
      out.set(row.user_id, {
        userId: row.user_id,
        points: normalise(row.points ?? []),
        latest: { date: row.latest.date, kg: Number(row.latest.kg) },
      });
    }
    return out;
  },

  /** The signed-in person's unit, from their account */
  myUnit: async (): Promise<WeightUnit> => {
    const userId = await signedInId();
    const { data, error } = await supabase.from('user_profiles').select('weight_unit').eq('user_id', userId).single();
    if (error) throw error;
    const unit = (data as { weight_unit?: unknown } | null)?.weight_unit;
    return isWeightUnit(unit) ? unit : 'kg';
  },

  /** Save the signed-in person's unit on their account */
  setMyUnit: async (unit: WeightUnit): Promise<void> => {
    const { error } = await supabase.rpc('set_my_weight_unit', { p_unit: unit });
    if (error) throw error;
  },

  /** Staff: the unit each of these clients uses. Anyone the caller may not see is left out. */
  units: async (userIds: string[]): Promise<Map<string, WeightUnit>> => {
    const out = new Map<string, WeightUnit>();
    if (userIds.length === 0) return out;
    const { data, error } = await supabase.rpc('weight_units', { p_user_ids: userIds });
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ user_id: string; unit: unknown }>) {
      out.set(row.user_id, isWeightUnit(row.unit) ? row.unit : 'kg');
    }
    return out;
  },
};
