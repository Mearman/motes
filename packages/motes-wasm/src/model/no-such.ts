/** What an index counts in a list. */
export const ITEM = { many: "items", one: "item" } as const;
/** What an index counts in a position. */
export const COORDINATE = { many: "coordinates", one: "coordinate" } as const;
/** What an index counts in a space. */
export const CELL = { many: "cells", one: "cell" } as const;

/**
 * What to say of an index that names nothing: how many there are, whether the index is a whole number at all, and the indexes that name one.
 * @param holder - What was asked, such as `itemAt: the list`.
 * @param counted - What the index counts.
 * @param count - How many the holder has.
 * @param index - The index, which may be any number.
 * @returns The sentence.
 */
export function noSuch(
  holder: string,
  counted: typeof CELL | typeof COORDINATE | typeof ITEM,
  count: number,
  index: number,
): string {
  const absent = Number.isInteger(index)
    ? `so there is no ${counted.one} ${String(index)}`
    : `and ${String(index)} is not a whole number`;
  if (count === 0) {
    return `${holder} is empty, ${absent}`;
  }

  return count === 1
    ? `${holder} has 1 ${counted.one}, ${absent} (use 0)`
    : `${holder} has ${String(count)} ${counted.many}, ${absent} (use 0 to ${String(count - 1)})`;
}
