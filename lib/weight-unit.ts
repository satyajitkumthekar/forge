/**
 * The unit a person's weights are shown and typed in: kilograms (the
 * default) or pounds. It is a setting on their account, so it follows them
 * to every device. Every weight is still stored in kilograms; the unit only
 * changes what is on screen (utils/units.ts does the sums).
 *
 * Two readers:
 *   * A person's own screens show their own unit.
 *   * Staff looking at a client see that client's unit, whatever their own
 *     is: wrap the client's part of the screen in <ClientWeights>.
 *
 * The last known unit is kept in the per-user cache so the first paint is
 * already right; the account is asked again each time the app opens.
 */

import { createContext, createElement, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { CACHE_KEYS, getCached, setCached } from './enhanced-cache';
import { weightDb } from './db-weight';
import { isWeightUnit, type WeightUnit } from '../utils/units';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ============================================
// THE SIGNED-IN PERSON'S OWN UNIT
// ============================================

function readOwn(): WeightUnit {
  const cached = getCached<unknown>(CACHE_KEYS.weightUnit);
  return isWeightUnit(cached) ? cached : 'kg';
}

/** Ask the account for the signed-in person's unit (on open, and after sign-in) */
export async function loadWeightUnit(): Promise<void> {
  const unit = await weightDb.myUnit();
  if (getCached<unknown>(CACHE_KEYS.weightUnit) === unit) return;
  setCached(CACHE_KEYS.weightUnit, unit);
  notify();
}

/**
 * Switch the signed-in person's unit. The screen changes at once; if the
 * account can't be reached it goes back and this throws, so the caller can
 * say so.
 */
export async function setWeightUnit(unit: WeightUnit): Promise<void> {
  const before = readOwn();
  if (unit === before) return;
  setCached(CACHE_KEYS.weightUnit, unit);
  notify();
  try {
    await weightDb.setMyUnit(unit);
  } catch (err) {
    // Only undo our own switch: a later tap may already have changed it
    if (readOwn() === unit) {
      setCached(CACHE_KEYS.weightUnit, before);
      notify();
    }
    throw err;
  }
}

/** The signed-in person's own unit, whoever's data is on screen */
export function useOwnWeightUnit(): WeightUnit {
  return useSyncExternalStore(subscribe, readOwn, () => 'kg');
}

// ============================================
// A CLIENT'S UNIT, FOR STAFF
// ============================================

const clientUnits = new Map<string, WeightUnit>();
const wanted = new Set<string>();
let flushing = false;

async function fetchUnits(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const units = await weightDb.units(ids);
  let changed = false;
  for (const id of ids) {
    // Someone the caller may not see comes back empty: kilograms, as stored
    const unit = units.get(id) ?? 'kg';
    if (clientUnits.get(id) !== unit) {
      clientUnits.set(id, unit);
      changed = true;
    }
  }
  if (changed) notify();
}

/**
 * Load these clients' units in one call, fresh. The admin grid does this
 * alongside its weigh-ins, so a client's numbers first appear in their unit.
 */
export function primeClientUnits(userIds: string[]): Promise<void> {
  return fetchUnits([...new Set(userIds)]);
}

/** A client whose unit isn't known yet: asked for together, a moment later */
function want(userId: string): void {
  if (clientUnits.has(userId)) return;
  wanted.add(userId);
  if (flushing) return;
  flushing = true;
  queueMicrotask(() => {
    flushing = false;
    const ids = [...wanted];
    wanted.clear();
    // Shown in kilograms (as stored) if this fails; opening them again asks again
    fetchUnits(ids).catch((err) => console.error('[Weight unit] Could not load client units:', err));
  });
}

const readClient = (userId: string) => (): WeightUnit | null => clientUnits.get(userId) ?? null;

const ClientUnit = createContext<WeightUnit | null>(null);

/**
 * Everything inside shows weights in this client's unit. For staff screens
 * about one client: a grid row, their training page, their history.
 */
export function ClientWeights({ userId, children }: { userId: string; children: ReactNode }) {
  const unit = useSyncExternalStore(subscribe, readClient(userId), () => null);
  useEffect(() => want(userId), [userId]);
  return createElement(ClientUnit.Provider, { value: unit ?? 'kg' }, children);
}

/** The unit for the weights on this screen: the client's inside
 *  <ClientWeights>, otherwise the signed-in person's own */
export function useWeightUnit(): WeightUnit {
  const client = useContext(ClientUnit);
  const own = useOwnWeightUnit();
  return client ?? own;
}
