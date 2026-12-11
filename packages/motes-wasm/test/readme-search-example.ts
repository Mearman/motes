import { createSearch, evaluateRun, mergeLogs, runSearch } from "@mearman/motes-wasm";
import type { SearchOptions } from "@mearman/motes-wasm";

const BUDGET = 16;
const POPULATION = 4;
const SHARDS = 2;
const RANGE = { max: 0.6, min: 0.1 };
const SIZE = 16;
const TICKS = 10;

const options: SearchOptions = {
  budget: BUDGET,
  model: "life",
  objectives: [{ direction: "maximise", name: "density" }],
  ranges: { density: RANGE },
  searcher: { name: "genetic", populationSize: POPULATION },
  seed: 1,
  ticks: TICKS,
  values: { size: SIZE },
};

// In one call, in this thread.
const sequential = runSearch(options);

// A step at a time, as a pool of Web Workers runs it: each worker calls evaluateRun on the plain options and run it is sent, and the records may come back in any order.
using search = createSearch(options);
while (!search.done) {
  const runs = [...search.ask()].reverse();
  search.tell(runs.map((run) => evaluateRun(options, run)));
}
export const identical = JSON.stringify(search.outcome()) === JSON.stringify(sequential);

// Shards of the log, run apart and merged, give the log of the whole search.
const shards = Array.from(
  { length: SHARDS },
  (_, index) => runSearch({ ...options, shard: { count: SHARDS, index: index + 1 } }).log,
);
export const shardsMerge = JSON.stringify(mergeLogs(shards)) === JSON.stringify(sequential.log);
