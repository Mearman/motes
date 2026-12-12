/**
 * The parameters whose names hold a filter's text, ignoring case.
 * @param names - The parameters' names.
 * @param filter - The text typed.
 * @returns The names that match, in order.
 */
export function filterParameters(names: readonly string[], filter: string): readonly string[] {
  const wanted = filter.trim().toLowerCase();

  return wanted === "" ? names : names.filter((name) => name.toLowerCase().includes(wanted));
}
