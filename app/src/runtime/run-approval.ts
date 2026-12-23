/** The code the user has run in this page: a link's code runs only once the user says so, and code they have run is not asked about again. */
const approved = new Set<string>();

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
