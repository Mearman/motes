/** The code the user has run in this page: code that is not the site's own runs only once the user says so, and code they have run is not asked about again. */
const approved = new Set<string>();

/** Why a page asks before it runs a model's code. It is said of code opened from a link and of code pasted into the site alike, so it names neither. */
export const WHY_ASKED =
  "This model's code is not part of this site, so it runs only when you say so.";

/**
 * Notes that the user ran a model's code.
 * @param source - The code.
 */
export function approveCode(source: string): void {
  approved.add(source);
}

/**
 * Whether the user has run a model's code since the page was loaded.
 * @param source - The code.
 * @returns Whether they have.
 */
export function isApproved(source: string): boolean {
  return approved.has(source);
}
