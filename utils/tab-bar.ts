/**
 * Whether the bottom tab bar is showing. app/(tabs)/_layout.tsx hides the
 * bar when Track would be its only tab; a screen's bottom bar (Track's food
 * box) then sits at the very bottom and keeps clear of the iPhone home
 * indicator itself, which the tab bar otherwise does for it.
 */

import { createContext, useContext } from 'react';
import type { ProgramAccess } from '@/utils/training';

export const TabBarShownContext = createContext(true);

export const useTabBarShown = () => useContext(TabBarShownContext);

/**
 * Whether this person may open the Program part (see programAccess). The
 * tab layout works it out once; the Program page reads it here, so typing
 * the page's address gets no further than the tab does.
 */
export const ProgramAccessContext = createContext<ProgramAccess>('checking');

export const useProgramAccess = () => useContext(ProgramAccessContext);
