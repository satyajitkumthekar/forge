/**
 * TodayFood - the day's food on Program, so the whole day is in one place:
 * the workout, the food, cardio and habits. The same totals and number
 * switches as the Log screen, to look at only; "Log food" opens Log on
 * today, which stays the place food is typed.
 *
 * It reads what Log last saved for an instant first look and never writes
 * that copy: Log may be saving a food while this is loading.
 */

import React, { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import Totals, { OptionalTotals } from '@/components/Totals';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import { getCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { optionalTargetsFrom } from '@/utils/macros';
import { askLogForToday } from '@/utils/open-log';
import { useMacroVisibility } from '@/utils/use-macro-visibility';
import type { FoodEntry, UserSettings } from '@/types';

export default function TodayFood({ today }: { today: string }) {
  const router = useRouter();
  const visibility = useMacroVisibility();
  const [entries, setEntries] = useState<FoodEntry[] | null>(() => getCached<FoodEntry[]>(CACHE_KEYS.entries(today)));
  const [settings, setSettings] = useState<UserSettings | null>(() => getCached<UserSettings>(CACHE_KEYS.settings));
  const [failed, setFailed] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      setFailed(false);
      setEntries(getCached<FoodEntry[]>(CACHE_KEYS.entries(today)));
      Promise.all([db.food.getByDate(today), db.settings.get()])
        .then(([freshEntries, freshSettings]) => {
          if (!live) return;
          setEntries(freshEntries);
          setSettings(freshSettings);
        })
        .catch(() => {
          if (live) setFailed(true);
        });
      return () => {
        live = false;
      };
    }, [today])
  );

  const openLog = () => {
    askLogForToday();
    router.navigate('/(tabs)');
  };

  const ready = entries !== null && settings !== null;
  const items = entries?.length ?? 0;

  return (
    <Card className="mt-2.5 px-4 pt-3.5 pb-1">
      {ready ? (
        <>
          {visibility.calories || visibility.protein ? (
            <Totals
              entries={entries}
              targetCalories={settings.target_calories}
              targetProtein={settings.target_protein}
              maintenanceCalories={settings.maintenance_calories}
              visibility={visibility}
            />
          ) : (
            <p className="text-sm text-ink-muted">
              {items === 0 ? 'Nothing logged yet' : `${items} ${items === 1 ? 'item' : 'items'} logged today`}
            </p>
          )}
          <OptionalTotals entries={entries} visibility={visibility} targets={optionalTargetsFrom(settings)} />
        </>
      ) : !failed ? (
        <div aria-label="Loading today's food">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-6 w-32 mt-2" />
        </div>
      ) : null}

      {failed && (
        <p className="text-xs text-danger mt-2" role="alert">
          {ready ? "Couldn't refresh your food. These may be old numbers." : "Couldn't load today's food. Check your connection."}
        </p>
      )}

      <Button variant="text" onClick={openLog} className="mt-1 px-0">
        Log food
      </Button>
    </Card>
  );
}
