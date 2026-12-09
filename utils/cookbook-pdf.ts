/**
 * Cookbook PDF helpers: checking a picked file before it goes anywhere, a
 * title from its file name, and sizes in plain words. Pure functions,
 * tested in tests/cookbook-pdf.test.mjs.
 */

export const COOKBOOK_MAX_BYTES = 20 * 1024 * 1024;
export const COOKBOOK_TITLE_MAX_CHARS = 80;

/** "820 KB", "3.4 MB" */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * What's wrong with a picked file before it is even opened, in plain words,
 * or null when it can be checked further.
 */
export function cookbookFileProblem(file: { name: string; type: string; size: number }): string | null {
  const looksPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!looksPdf) return "That file isn't a PDF. Choose the PDF of the cookbook.";
  if (file.size === 0) return 'That PDF is empty. Export it again and try again.';
  if (file.size > COOKBOOK_MAX_BYTES) {
    return `This PDF is ${formatFileSize(file.size)}. The most a cookbook can be is 20 MB. Export it smaller (for example with compressed images) and try again.`;
  }
  return null;
}

/** "Priyas_High-Protein Kitchen (2).pdf" to "Priyas High-Protein Kitchen (2)" */
export function titleFromFileName(name: string): string {
  const title = name
    .replace(/\.pdf$/i, '')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, COOKBOOK_TITLE_MAX_CHARS)
    .trim();
  return title || 'Cookbook';
}

/** What's wrong with a typed title, or null */
export function cookbookTitleProblem(title: string): string | null {
  const t = title.trim();
  if (!t) return 'Give the cookbook a title';
  if (t.length > COOKBOOK_TITLE_MAX_CHARS) return `Keep the title under ${COOKBOOK_TITLE_MAX_CHARS} characters`;
  return null;
}

/** "Priya" from "Priya Sharma", or the email when there is no name */
export function firstName(fullName: string | null | undefined, email: string): string {
  return fullName?.trim().split(/\s+/)[0] || email;
}
