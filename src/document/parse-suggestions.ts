const MAX_EDIT_DISTANCE = 2;

function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_value, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      current.push(
        Math.min(
          (previous[column] ?? 0) + 1,
          (current[column - 1] ?? 0) + 1,
          (previous[column - 1] ?? 0) + (a.charAt(row - 1) === b.charAt(column - 1) ? 0 : 1),
        ),
      );
    }
    previous = current;
  }

  return previous[b.length] ?? 0;
}

/**
 * The name of a member of the model API a misspelt name is nearest to.
 * @param name - The name written.
 * @param candidates - The names the dialect has.
 * @returns The nearest, when one is within two edits and keeps some of the name.
 */
export function nearest(name: string, candidates: readonly string[]): string | undefined {
  const best = candidates
    .map((candidate) => ({
      candidate,
      edits: distance(name.toLowerCase(), candidate.toLowerCase()),
    }))
    .toSorted((a, b) => a.edits - b.edits)[0];

  return best !== undefined && best.edits <= MAX_EDIT_DISTANCE && best.edits < name.length
    ? best.candidate
    : undefined;
}
