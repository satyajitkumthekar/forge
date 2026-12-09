/**
 * Copies Mozilla PDF.js (the pinned pdfjs-dist in devDependencies) into
 * public/pdfjs/<version>/, where the app loads it at runtime for cookbook
 * PDFs. Metro never bundles it: lib/pdf.ts adds it as a module script the
 * first time a cookbook is opened or uploaded.
 *
 * The legacy build is used on purpose: it runs on older iPhones too.
 * Files are renamed .mjs -> .js so every server sends a JavaScript type.
 *
 * After changing the pdfjs-dist version:
 *   node scripts/vendor-pdfjs.mjs
 * then update PDFJS_VERSION in lib/pdf.ts and delete the old folder.
 */

import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = join(root, 'node_modules', 'pdfjs-dist');
const { version } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const out = join(root, 'public', 'pdfjs', version);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

cpSync(join(pkgDir, 'legacy', 'build', 'pdf.min.mjs'), join(out, 'pdf.min.js'));
cpSync(join(pkgDir, 'legacy', 'build', 'pdf.worker.min.mjs'), join(out, 'pdf.worker.min.js'));
cpSync(join(pkgDir, 'LICENSE'), join(out, 'LICENSE'));
// Fetched by the worker only when a PDF needs them
cpSync(join(pkgDir, 'standard_fonts'), join(out, 'standard_fonts'), { recursive: true });
cpSync(join(pkgDir, 'iccs'), join(out, 'iccs'), { recursive: true });
mkdirSync(join(out, 'wasm'), { recursive: true });
for (const file of [
  'openjpeg.wasm',
  'openjpeg_nowasm_fallback.js',
  'qcms_bg.wasm',
  'jbig2.wasm',
  'jbig2_nowasm_fallback.js',
  'LICENSE_OPENJPEG',
  'LICENSE_PDFJS_OPENJPEG',
  'LICENSE_QCMS',
  'LICENSE_PDFJS_QCMS',
  'LICENSE_JBIG2',
  'LICENSE_PDFJS_JBIG2',
]) {
  cpSync(join(pkgDir, 'wasm', file), join(out, 'wasm', file));
}

console.log(`PDF.js ${version} copied to public/pdfjs/${version}/`);
