/**
 * Whether the bottom tab bar is showing. app/(tabs)/_layout.tsx hides the
 * bar when Track would be its only tab; a screen's bottom bar (Track's food
 * box) then sits at the very bottom and keeps clear of the iPhone home
 * indicator itself, which the tab bar otherwise does for it.
 */

import { createContext, useContext } from 'react';

export const TabBarShownContext = createContext(true);

export const useTabBarShown = () => useContext(TabBarShownContext);
