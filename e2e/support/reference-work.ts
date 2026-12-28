import { parentPort, workerData } from "node:worker_threads";
import type { MessagePort } from "node:worker_threads";

/** The words of memory one piece walks over: more than a processor core keeps to itself, as an interpreter's heap is, so work that crowds the machine's memory slows the piece as well. */
const WORDS = 4_194_304;
/** The steps of one piece: enough that it is held up by the machine's other work many times over, as a long run is, and not let through ahead of it as a short burst is. */
const STEPS = 20_000_000;
/** How long the thread rests after a piece, as a multiple of what the piece took, so measuring takes a small share of one core whatever the machine's speed. */
const REST = 4;
/** The multiplier and the increment of the generator that picks each word (Numerical Recipes' linear congruential generator). */
const MULTIPLIER = 1_664_525;
const INCREMENT = 1_013_904_223;

/** The memory the work walks over, a power of two words long so a mask keeps each step inside it. */
const memory = new Uint32Array(WORDS);

/**
 * Does one piece of the reference work: a walk over the memory in an order the processor cannot guess, changing each word it reads.
 * @param from - Where the walk starts.
 * @returns Where it ended, which the next piece starts from, so no piece can be left out as unused.
 */
function piece(from: number): number {
  let at = from;
  for (let step = 0; step < STEPS; step += 1) {
    at = (Math.imul(at, MULTIPLIER) + INCREMENT) >>> 0;
    const word = at & (WORDS - 1);
    memory[word] = (memory[word] ?? 0) ^ at;
  }

  return at;
}

/**
 * Does a piece and rests, counts the beat and says so, and goes on to the next.
 * @param port - Where each beat is said.
 * @param counter - Where the beats are counted.
 * @param from - Where the piece starts.
 */
function beat(port: Readonly<MessagePort>, counter: Int32Array, from: number): void {
  const began = performance.now();
  const reached = piece(from);
  setTimeout(
    () => {
      Atomics.add(counter, 0, 1);
      port.postMessage(undefined);
      beat(port, counter, reached);
    },
    REST * (performance.now() - began),
  );
}

if (parentPort === null || !(workerData instanceof SharedArrayBuffer)) {
  throw new Error("the reference work runs in a worker thread that is given its counter");
}
beat(parentPort, new Int32Array(workerData), 0);
