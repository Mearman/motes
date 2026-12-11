import * as motes from "@mearman/motes-wasm";
import { goldenWorlds } from "./golden-worlds.ts";

/** The browser bundle's only job: compute the golden worlds with the browser build and publish them, on a page or in a worker, for the test to read. */
Object.defineProperty(globalThis, "motesGoldenWorlds", { value: goldenWorlds(motes) });
