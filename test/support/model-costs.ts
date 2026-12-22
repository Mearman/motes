/**
 * What one tick of each registered model costs a test on an idle host, in milliseconds of CPU time: the slowest of repeated runs of the printed program of the model's corpus case (`document-corpus.unit.test.ts`), which is the heaviest way the suite drives a model, over the ticks it ran. A case's first run also pays for loading the program, so a model that costs little per tick shows that fixed cost spread over its few ticks, and the floor of a derived budget covers the rest. The one model with no ticks in the corpus, `percolation`, has the cost of ten ticks of the engine's own run.
 * A test that steps a model derives its budget from the ticks it runs and this cost, so a heavy model and a light one are each given the time their own work needs. A registered model has a row here, and `test-budgets.unit.test.ts` fails for one that has none and for a row of a model that is no longer registered.
 */
export const MS_PER_TICK: Readonly<Record<string, number>> = {
  "ant-foraging": 15,
  "canal-builders": 12,
  droplets: 15,
  erosion: 39,
  evolution: 7,
  "fire-succession": 24,
  flocking: 27,
  "forest-fire": 9.1,
  "heat-diffusion": 8.8,
  "heat-seekers": 12,
  "heavens-river": 1400,
  "hex-trails": 1.1,
  life: 21,
  "life-cubic": 68,
  "life-hypercubic": 110,
  "light-competition": 34,
  particles: 28,
  percolation: 2.4,
  planet: 12,
  "predator-prey": 12,
  "rabbits-grass": 5.3,
  "rain-flow": 23,
  "reaction-diffusion": 25,
  "reservoir-valley": 16,
  sandpile: 7.4,
  "seed-dispersal": 25,
  segregation: 25,
  "slime-mould": 17,
  sugarscape: 27,
  termites: 20,
  "terrain-dig": 3.2,
  traffic: 5.9,
  trails: 1.1,
  virus: 4.6,
  voting: 16,
  watershed: 35,
};

/**
 * What one tick of a registered model costs the engine.
 * @param id - The registered model.
 * @returns The milliseconds of one tick on an idle host.
 * @throws RangeError when the model has no row in `MS_PER_TICK`.
 */
export function msPerTick(id: string): number {
  const cost = MS_PER_TICK[id];
  if (cost === undefined) {
    throw new RangeError(
      `no cost per tick is recorded for ${id}: measure it and add its row to MS_PER_TICK`,
    );
  }

  return cost;
}
