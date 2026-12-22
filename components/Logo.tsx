/**
 * Logo - the Superhuman Lab mark: a dot inside two rings, on its own with no
 * tile behind it. One colour, the app's clay, so it follows light and dark
 * mode; to recolour it, change the text colour here.
 *
 * The same drawing is on the phone home screen (public/icon-*.png) and the
 * browser tab (public/favicon.ico), so change them together.
 */

import React from 'react';

export default function Logo({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="-29 -29 58 58"
      className={`w-16 h-16 text-clay ${className}`}
      fill="none"
      stroke="currentColor"
      role="img"
      aria-label="Superhuman Lab logo"
    >
      <circle r="27.5" strokeWidth="2" strokeOpacity="0.42" />
      <circle r="17" strokeWidth="2.4" strokeOpacity="0.9" />
      <circle r="7.4" fill="currentColor" stroke="none" />
    </svg>
  );
}
