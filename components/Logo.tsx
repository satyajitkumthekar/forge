/**
 * Logo - the Superhuman Lab mark: a dot inside two rings made of small dots,
 * on its own with no tile behind it. One colour, the app's clay, so it follows
 * light and dark mode; to recolour it, change the text colour here.
 *
 * The same drawing is on the phone home screen (public/icon-*.png) and, with
 * fewer and bigger dots, in the browser tab (public/favicon.ico), so change
 * them together.
 */

import React from 'react';

const ring = (radius: number, count: number, size: number, opacity: number) =>
  Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count - Math.PI / 2;
    return (
      <circle
        key={`${radius}-${i}`}
        cx={(radius * Math.cos(angle)).toFixed(2)}
        cy={(radius * Math.sin(angle)).toFixed(2)}
        r={size}
        fillOpacity={opacity}
      />
    );
  });

export default function Logo({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="-29 -29 58 58"
      className={`w-16 h-16 text-clay ${className}`}
      fill="currentColor"
      role="img"
      aria-label="Superhuman Lab logo"
    >
      {ring(26.6, 30, 1.55, 0.55)}
      {ring(16.4, 18, 1.75, 0.95)}
      <circle r="7" />
    </svg>
  );
}
