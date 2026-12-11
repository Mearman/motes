import { exactPowerOfTwo } from "./math.ts";

/**
 * A request to move some of a conserved quantity from one cell's balance to another's.
 */
export interface Transfer {
  /** The index of the balance the amount leaves. */
  readonly from: number;
  /** The index of the balance the amount arrives at. */
  readonly to: number;
  /** How much is requested. A finite number, at least 0. */
  readonly amount: number;
}

const DEFAULT_QUANTUM_EXPONENT = -20;

/**
 * The default quantum of a conserved quantity: every balance is a multiple of it and every transfer is rounded down to one. A power of two, so that adding and subtracting multiples of it is exact in double precision while magnitudes stay below 2^33.
 */
export const DEFAULT_QUANTUM = exactPowerOfTwo(DEFAULT_QUANTUM_EXPONENT);

/**
 * Settles a batch of transfers against balances and returns the change to apply to each, conserving the total exactly.
 *
 * Every request is judged against the balances as they were before the batch, not against each other's effects, so the outcome does not depend on the order the requests were made in. Requests out of one balance are served in the canonical order of their destination (then amount); when they ask for more than the balance holds, each is scaled by the same factor so the source ends at zero rather than below. Each amount actually moved is rounded down to a multiple of `quantum`, so with balances that are multiples of `quantum` every addition and subtraction is exact: the changes sum to exactly zero, and adding them to the balances leaves the sum of all balances unchanged to the last bit.
 * @param balances - The balances before the batch. Each must be a multiple of `quantum`. Not modified.
 * @param transfers - The requests, in any order. Requests from a cell to itself change nothing.
 * @param quantum - The smallest unit that can move, a power of two. Defaults to {@link DEFAULT_QUANTUM}.
 * @returns A new array, one entry per balance: the net amount to add to it (negative for a source).
 * @throws RangeError when a request names an index outside `balances` or asks for a negative or non-finite amount.
 */
export function settleTransfers(
  balances: Readonly<Float64Array>,
  transfers: readonly Transfer[],
  quantum: number = DEFAULT_QUANTUM,
): Float64Array {
  for (const { amount, from, to } of transfers) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0) {
      throw new RangeError("a transfer must name integer balance indices");
    }
    if (from >= balances.length || to >= balances.length) {
      throw new RangeError("a transfer names a balance that does not exist");
    }
    if (!Number.isFinite(amount) || amount < 0) {
      throw new RangeError(
        `a transfer amount must be finite and not negative, received ${String(amount)}`,
      );
    }
  }

  // Canonical order: by source, then destination, then amount. Sorting makes the result independent of the order requests arrived in.
  const ordered = transfers
    .filter(({ amount, from, to }) => from !== to && amount > 0)
    .toSorted((a, b) => a.from - b.from || a.to - b.to || a.amount - b.amount);

  const change = new Float64Array(balances.length);
  let start = 0;
  while (start < ordered.length) {
    const source = ordered[start]?.from;
    if (source === undefined) {
      break;
    }
    let end = start;
    let requested = 0;
    while (ordered[end]?.from === source) {
      requested += ordered[end]?.amount ?? 0;
      end++;
    }
    const available = Math.max(balances[source] ?? 0, 0);
    const scale = requested > available ? available / requested : 1;
    let remaining = available;
    for (const request of ordered.slice(start, end)) {
      const moved = Math.min(Math.floor((request.amount * scale) / quantum) * quantum, remaining);
      remaining -= moved;
      change[request.from] = (change[request.from] ?? 0) - moved;
      change[request.to] = (change[request.to] ?? 0) + moved;
    }
    start = end;
  }

  return change;
}
