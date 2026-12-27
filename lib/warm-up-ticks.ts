/**
 * Which warm-up sets are ticked today, by exercise ("session id:exercise key"
 * to the warm-ups' places from 0). A warm-up is never logged: its tick only
 * keeps the client's place in the workout, so it is kept on this device for
 * the day and never sent anywhere.
 */

const STORAGE_KEY = 'warm-up-ticks';

export type WarmUpTicks = Record<string, number[]>;

export function loadWarmUpTicks(today: string): WarmUpTicks {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    return saved?.on === today && saved.ticks ? saved.ticks : {};
  } catch {
    return {};
  }
}

export function saveWarmUpTicks(today: string, ticks: WarmUpTicks): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ on: today, ticks }));
  } catch {
    // Storage is full or turned off: the ticks still show until the app closes
  }
}
