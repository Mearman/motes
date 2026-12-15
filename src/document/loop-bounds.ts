/** The widest square a registered model offers, in cells a side. */
const LARGEST_SIDE = 256;

/** The cells of the widest square world a registered model offers. */
const LARGEST_WORLD_CELLS = LARGEST_SIDE * LARGEST_SIDE;

/** The most passes a loop may make for each cell of the largest world, counting the constant counts and guards of loops nested in one another. */
const PASSES_PER_CELL = 256;

/** A loop visits every cell and revisits each once: a flood fill scans the cells and then drains a queue of them. */
const VISITS_PER_CELL = 2;

/** The most passes one loop may be given by a constant count or a guard: twice the cells of the largest registered world. */
export const MAX_LOOP_COUNT = VISITS_PER_CELL * LARGEST_WORLD_CELLS;

/** How deep loops nest in one body: a scan of the cells, a scan of a neighbour list and a search over a list of results, with one more for a guard around them. */
export const MAX_LOOP_DEPTH = 4;

/** The most passes the innermost of nested loops runs for one pass of the outermost, counting only constant counts and guards: 256 passes for each cell of the largest registered world. A count that is not a constant (the cells of a kind, the length of a list) is bounded by the world and counts as 1 here. */
export const MAX_LOOP_PRODUCT = PASSES_PER_CELL * LARGEST_WORLD_CELLS;

/** The most cells an engine system may visit at once over a patches kind with no halo, and the most a list of a kind's motes may hold: the engine's `MAX_DENSE_VISIT`. A tier that can have more cells is visited through a halo around its woken cells. */
export const MAX_DENSE_VISIT = 1_000_000;
