/**
 * Mozilla PDF.js for cookbook PDFs, loaded only when one is opened or
 * uploaded. The pinned build lives in public/pdfjs/<version>/ (copied by
 * scripts/vendor-pdfjs.mjs) and Metro never bundles it: the first call adds
 * it as a module script, which sets globalThis.pdfjsLib.
 *
 * Pages are drawn to images (not kept as canvases) so long PDFs stay light
 * on phones; the viewer only keeps the pages near the screen.
 */

import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

export type { PDFDocumentProxy, PDFPageProxy };

export const PDFJS_VERSION = '6.5.438';
const BASE = `/pdfjs/${PDFJS_VERSION}/`;

type PdfjsLib = typeof import('pdfjs-dist');

let loading: Promise<PdfjsLib> | null = null;

const loaded = (): PdfjsLib | undefined => (globalThis as unknown as { pdfjsLib?: PdfjsLib }).pdfjsLib;

/** PDF.js itself; added to the page once, retried on the next call if it failed */
export function loadPdfjs(): Promise<PdfjsLib> {
  if (typeof document === 'undefined') return Promise.reject(new Error('PDF.js needs a browser'));
  const ready = loaded();
  if (ready) return Promise.resolve(ready);
  if (loading) return loading;

  loading = new Promise<PdfjsLib>((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = `${BASE}pdf.min.js`;
    script.onload = () => {
      const lib = loaded();
      if (!lib) {
        reject(new Error('PDF.js did not start'));
        return;
      }
      lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.js`;
      resolve(lib);
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('PDF.js did not load'));
    };
    document.head.appendChild(script);
  }).catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

/**
 * Open a PDF from its bytes. PDF.js takes the bytes it is given over to its
 * worker, so it gets a copy and the caller's buffer stays usable.
 */
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const lib = await loadPdfjs();
  return lib.getDocument({
    data: new Uint8Array(data.slice(0)),
    standardFontDataUrl: `${BASE}standard_fonts/`,
    wasmUrl: `${BASE}wasm/`,
    iccUrl: `${BASE}iccs/`,
    enableXfa: false,
  }).promise;
}

/** Let go of an open PDF and its worker */
export function closePdf(doc: PDFDocumentProxy | null | undefined): void {
  if (!doc) return;
  doc.loadingTask.destroy().catch(() => {});
}

export type PdfProblem = 'password' | 'invalid' | 'other';

/** Why a PDF wouldn't open, for a plain-words message */
export function pdfProblem(err: unknown): PdfProblem {
  const name = (err as { name?: string } | null)?.name;
  if (name === 'PasswordException') return 'password';
  if (name === 'InvalidPDFException') return 'invalid';
  return 'other';
}

export interface PageImage {
  url: string;
  /** Drawn size in pixels */
  width: number;
  height: number;
}

/** Largest picture drawn for one page: phones run out of memory past this */
const MAX_PAGE_WIDTH = 1600;
const MAX_PAGE_PIXELS = 4_000_000;

/**
 * Draw one page as an image `cssWidth` wide on screen, sharp on the
 * device's screen and with some room to zoom. Free it with URL.revokeObjectURL.
 */
export async function drawPage(page: PDFPageProxy, cssWidth: number, zoomRoom = 1.25): Promise<PageImage> {
  const base = page.getViewport({ scale: 1 });
  const pixelRatio = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
  let width = Math.min(cssWidth * pixelRatio * zoomRoom, MAX_PAGE_WIDTH);
  const ratio = base.height / base.width;
  if (width * width * ratio > MAX_PAGE_PIXELS) width = Math.sqrt(MAX_PAGE_PIXELS / ratio);
  const viewport = page.getViewport({ scale: width / base.width });

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  try {
    await page.render({ canvas, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error('Could not draw the page');
    return { url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height };
  } finally {
    // Safari keeps canvas memory until the size is zeroed
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
}

/** A page's shape (height / width), for placeholders before it is drawn */
export function pageRatio(page: PDFPageProxy): number {
  const v = page.getViewport({ scale: 1 });
  return v.height / v.width;
}
