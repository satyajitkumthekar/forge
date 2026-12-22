// Note: we deliberately do NOT use expo-router's ScrollViewStyleReset.
// It pins html/body/#root to `height: 100%`, which resolves against the
// viewport as measured at first layout — during PWA launch that measurement
// is short (status bar/insets still settling), leaving the tab bar floating
// above the bottom until a navigation forces re-layout. `100dvh` tracks the
// live viewport natively. viewportFrame below replicates the rest of the reset.

import { tokens } from '../lib/design-tokens';
import { THEME_BOOT_SCRIPT } from '../lib/theme';

// This file is web-only and used to configure the root HTML for every
// web page during static rendering.
// The contents of this function only run in Node.js environments and
// do not have access to the DOM or browser APIs.
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />

        {/* Self-hosted Inter (no external font requests) */}
        <link rel="preload" href="/fonts/InterVariable.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        {/* Self-hosted Source Serif 4, for titles and the big numbers */}
        <link rel="preload" href="/fonts/SourceSerif4Variable.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />

        {/* PWA Configuration */}
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content={tokens.colors.paper.DEFAULT} />
        {/* Dark mode, when it is on, goes on before the first paint */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />

        {/* Apple Touch Icons */}
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="apple-touch-icon" href="/icon-180.png" />

        {/* iOS PWA Support */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="Superhuman Lab" />

        {/* Android PWA Support */}
        <meta name="mobile-web-app-capable" content="yes" />

        {/* Viewport frame + body-scroll disable (replaces ScrollViewStyleReset — see note at top) */}
        <style dangerouslySetInnerHTML={{ __html: viewportFrame }} />

        {/* The page colour before the stylesheet arrives */}
        <style dangerouslySetInnerHTML={{ __html: pageBackground }} />
        {/* Add any additional <head> elements that you want globally available on web... */}
      </head>
      <body>{children}</body>
    </html>
  );
}

// The look follows the app's own Dark mode switch, never the phone's
// setting, so the launch flashes neither black nor white
const pageBackground = `
body {
  background-color: ${tokens.colors.paper.DEFAULT};
}
[data-theme="dark"] body {
  background-color: ${tokens.darkColors.paper.DEFAULT};
}`;

// The app frame. 100dvh = dynamic viewport height: the browser keeps it in
// sync as UI chrome/insets settle, so the tab bar can never be stranded by a
// stale first-layout measurement. 100% fallback for pre-dvh browsers.
const viewportFrame = `
html, body, #root {
  height: 100%;
}
@supports (height: 100dvh) {
  html, body, #root {
    height: 100dvh;
  }
}
body {
  overflow: hidden;
}
#root {
  display: flex;
}`;
