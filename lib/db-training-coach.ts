/**
 * Coach-side training reads that db.training (lib/db-training.ts) doesn't
 * have yet: a client's cardio minutes for the month calendar, and which
 * clients have programs to copy from. Fold these into db.training when
 * convenient.
 * ABSTRACTION: screens never call Supabase directly.
 *
 * Select only, under row-level rules: staff read their clients' rows (an
 * admin everyone's), anyone their own. Every call throws on failure;
 * callers show the error (no hidden retries).
 */

import { supabase } from './supabase';
import type { CardioLog } from '../types/training';

export const trainingCoachDb = {
  /** A client's cardio minutes, day by day, between two days (any length) */
  cardioLogs: async (userId: string, from: string, to: string): Promise<CardioLog[]> => {
    const { data, error } = await supabase
      .from('cardio_logs')
      .select('log_date, minutes')
      .eq('user_id', userId)
      .gte('log_date', from)
      .lte('log_date', to)
      .order('log_date');
    if (error) throw error;
    return (data ?? []) as CardioLog[];
  },

  /**
   * Who has a program the signed-in coach can see (their clients, everyone
   * for an admin), with how many. Cancelled programs (ended before they
   * began) don't count.
   */
  programOwners: async (): Promise<Map<string, number>> => {
    const { data, error } = await supabase.from('client_programs').select('user_id, start_date, end_date');
    if (error) throw error;
    const counts = new Map<string, number>();
    for (const row of (data ?? []) as { user_id: string; start_date: string; end_date: string }[]) {
      if (row.end_date < row.start_date) continue;
      counts.set(row.user_id, (counts.get(row.user_id) ?? 0) + 1);
    }
    return counts;
  },
};
