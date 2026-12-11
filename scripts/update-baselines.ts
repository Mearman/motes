import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { baselineFor } from "../test/support/baselines.ts";
import { models } from "../src/models/index.ts";

/** Recomputes the stored metrics of every model. Run after a deliberate change to a model, and review the diff: a baseline moving is a behaviour change. */
const baselines = Object.fromEntries(models.map((model) => [model.id, baselineFor(model)]));
writeFileSync(
  join(import.meta.dirname, "..", "test", "baselines", "models.json"),
  `${JSON.stringify(baselines, null, 2)}\n`,
);
