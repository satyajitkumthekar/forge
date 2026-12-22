/**
 * Logo - the Superhuman Lab mark: a gold dot inside two rings, on a near
 * black tile. The same drawing is on the phone home screen (public/icon-*.png)
 * and the browser tab (assets/images/favicon.png), so change them together.
 *
 * Its two colours belong to the logo, not to the app's look: they are the
 * same in light and dark mode, which is why they are not theme colours.
 */

import React from 'react';

export default function Logo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={`w-16 h-16 ${className}`} role="img" aria-label="Superhuman Lab logo">
      <rect width="100" height="100" rx="22" fill="#0A0A0B" />
      <g transform="translate(50 50) scale(1.16)" fill="none" stroke="#FDC36B">
        <circle r="27.5" strokeWidth="2" strokeOpacity="0.42" />
        <circle r="17" strokeWidth="2.4" strokeOpacity="0.9" />
        <circle r="7.4" fill="#FDC36B" stroke="none" />
      </g>
    </svg>
  );
}
