/**
 * Tabs Layout - Main App Navigation
 * Native headers are disabled; each visible screen renders its own header
 * on the page (Settings lives there, not in headerRight).
 *
 * The bar is Track | Program | Admin. Program shows only for someone with
 * training whom the owner has switched it on for (staff always see their
 * own), Admin only for admins and coaches ("Clients" for a coach). When
 * Track would be the only tab, the bar is hidden: nothing to switch to.
 * Meals is not a tab: Track's Meals button opens it as a full page with a
 * back arrow, so the bar hides there too.
 */

import React, { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { tokens } from '@/lib/design-tokens';
import { db } from '@/lib/database';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { loadWeightUnit } from '@/lib/weight-unit';
import { ProgramAccessContext, TabBarShownContext } from '@/utils/tab-bar';
import { programAccess } from '@/utils/training';
import Svg, { Circle, Path } from 'react-native-svg';

// Account type, training and the Program switch change rarely. All three
// are cached per person so the bar never pops in or out after a round-trip
// on open, and all are checked again on every open, so a change shows the
// next time. Coming back to an app left open counts as opening it for the
// Program tab: a switch the owner flipped meanwhile shows without a reload.
const TAB_FLAGS_TTL = 30 * 24 * 60 * 60 * 1000;
const RECHECK_AFTER = 60 * 1000;

// Thin outline icons, one family: the chosen tab's lines are a touch heavier
const line = (color: string, focused: boolean) => ({
  stroke: color,
  strokeWidth: focused ? 1.8 : 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  fill: 'none',
});

const TrackIcon = ({ color, focused }: { color: string; focused: boolean }) => (
  <Svg width="22" height="22" viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="8.5" {...line(color, focused)} />
    <Path d="M12 7.5V12l3 2" {...line(color, focused)} />
  </Svg>
);

const TrainIcon = ({ color, focused }: { color: string; focused: boolean }) => (
  <Svg width="22" height="22" viewBox="0 0 24 24" fill="none">
    <Path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11" {...line(color, focused)} />
  </Svg>
);

// Two people: Admin opens on the client list
const AdminIcon = ({ color, focused }: { color: string; focused: boolean }) => (
  <Svg width="22" height="22" viewBox="0 0 24 24" fill="none">
    <Circle cx="9.5" cy="8.5" r="3.25" {...line(color, focused)} />
    <Path d="M3.5 19.5v-.5a4 4 0 014-4h4a4 4 0 014 4v.5" {...line(color, focused)} />
    <Path d="M15.5 5.4a3.25 3.25 0 010 6.2M20.5 19.5v-.5a4 4 0 00-2.75-3.8" {...line(color, focused)} />
  </Svg>
);

export default function TabLayout() {
  // 'admin' and 'coach' both get the staff tab; a coach's copy is scoped
  // to their assigned clients and titled "Clients"
  const [accountType, setAccountType] = useState<string | null>(
    () => getCached<string>(CACHE_KEYS.accountType)
  );

  // True once the account type and the Program switch have each answered
  // (or failed) on this open
  const [typeChecked, setTypeChecked] = useState(false);
  const [switchChecked, setSwitchChecked] = useState(false);

  // Check the account tier (cache-first, revalidate in background)
  useEffect(() => {
    const checkAccountType = async () => {
      try {
        const status = await db.rateLimit.getStatus();
        setCached(CACHE_KEYS.accountType, status.account_type, TAB_FLAGS_TTL);
        setAccountType(status.account_type);
      } catch (err) {
        console.error('Error checking account type:', err);
      } finally {
        setTypeChecked(true);
      }
    };

    checkAccountType();
  }, []);

  // The Program tab only appears for someone who has (or had) a program or
  // a workout. Cached so it doesn't pop in late; checked again on every
  // open, so a newly assigned program shows the tab next time the app opens.
  const [hasTraining, setHasTraining] = useState<boolean>(
    () => getCached<boolean>(CACHE_KEYS.hasTraining) === true
  );

  // The owner shows the Program part client by client; off by default.
  // Cached and checked again the same way.
  const [programEnabled, setProgramEnabled] = useState<boolean>(
    () => getCached<boolean>(CACHE_KEYS.programEnabled) === true
  );

  useEffect(() => {
    let lastCheck = 0;

    const check = () => {
      lastCheck = Date.now();
      db.training
        .hasTraining()
        .then((value) => {
          setCached(CACHE_KEYS.hasTraining, value, TAB_FLAGS_TTL);
          setHasTraining(value);
        })
        .catch((err) => console.error('Error checking training:', err));
      db.access
        .getProgramEnabled()
        .then((value) => {
          setCached(CACHE_KEYS.programEnabled, value, TAB_FLAGS_TTL);
          setProgramEnabled(value);
        })
        // Keep the last known answer; the next open asks again
        .catch((err) => console.error('Error checking the Program switch:', err))
        .finally(() => setSwitchChecked(true));
      // kg or lbs is on the account: pick up a switch made on another device
      loadWeightUnit().catch((err) => console.error('Error checking kg or lbs:', err));
    };

    check();

    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastCheck > RECHECK_AFTER) check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const isStaff = accountType === 'admin' || accountType === 'coach';
  const access = programAccess({
    staff: isStaff,
    enabled: programEnabled,
    checked: typeChecked && switchChecked,
  });
  const showProgram = hasTraining && access === 'yes';
  // Track alone needs no bar
  const showBar = showProgram || isStaff;

  return (
    <ProgramAccessContext.Provider value={access}>
    <TabBarShownContext.Provider value={showBar}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: tokens.colors.ink.DEFAULT,
          tabBarInactiveTintColor: tokens.colors.ink.muted,
          tabBarLabelStyle: { fontSize: 11, fontWeight: '500' },
          tabBarStyle: showBar
            ? {
                backgroundColor: tokens.colors.paper.raised,
                borderTopWidth: 1,
                borderTopColor: tokens.colors.line.DEFAULT,
                elevation: 0,
                shadowOpacity: 0,
              }
            : { display: 'none' },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Track',
            tabBarIcon: ({ color, focused }) => <TrackIcon color={color} focused={focused} />,
          }}
        />
        <Tabs.Screen
          name="dashboard"
          options={{
            title: 'Dashboard',
            href: null, // Hidden: replaced by the Track calendar; screen kept because utils are shared with admin
          }}
        />
        {/* Opened from Track's Meals button, as a full page with a back arrow */}
        <Tabs.Screen
          name="meals"
          options={{
            title: 'Meals',
            href: null,
            tabBarStyle: { display: 'none' },
          }}
        />
        <Tabs.Screen
          name="train"
          options={{
            title: 'Program',
            tabBarIcon: ({ color, focused }) => <TrainIcon color={color} focused={focused} />,
            href: showProgram ? undefined : null,
          }}
        />
        <Tabs.Screen
          name="feedback"
          options={{
            title: 'Feedback',
            href: null, // Hidden for all users
          }}
        />
        {/* Staff-only Tab: the full dashboard for admins, scoped clients for coaches */}
        <Tabs.Screen
          name="analytics"
          options={{
            title: accountType === 'coach' ? 'Clients' : 'Admin',
            tabBarIcon: ({ color, focused }) => <AdminIcon color={color} focused={focused} />,
            href: isStaff ? undefined : null,
          }}
        />
      </Tabs>
    </TabBarShownContext.Provider>
    </ProgramAccessContext.Provider>
  );
}
