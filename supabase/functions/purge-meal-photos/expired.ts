/**
 * Which files in a storage folder are past their keep-by date. Kept apart
 * from the function so it can be tested without storage (no imports).
 */

/** A row from a storage folder listing. A sub-folder has no id and no date. */
export interface ListedFile {
  name: string;
  id?: string | null;
  created_at?: string | null;
}

/**
 * The names of the files created before the cutoff. Anything without a
 * readable date is left alone: a file is only ever deleted on proof of age.
 */
export function expiredNames(files: ListedFile[], cutoffMs: number): string[] {
  return files
    .filter((file) => {
      if (!file.id || !file.created_at) return false;
      const created = new Date(file.created_at).getTime();
      return Number.isFinite(created) && created < cutoffMs;
    })
    .map((file) => file.name);
}
