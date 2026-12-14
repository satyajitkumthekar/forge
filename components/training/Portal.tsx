/**
 * Portal - draws a full-screen layer straight under <body>. Inside a tab
 * screen the tab bar is painted over anything fixed, whatever its z-index,
 * and it covered the bottom buttons (the same fix as FoodPhotoViewer).
 * Every training layer goes through here, so they stack by z-index alone:
 * panels 60, builders and the logger 65, toasts 70, sheets and dialogs 80.
 */

import React from 'react';
import { createPortal } from 'react-dom';

export default function Portal({ children }: { children: React.ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}
