import { createPaletteClient } from "@mearman/motes/blocks";
import type { PaletteClient, PaletteService } from "@mearman/motes/blocks";

let client: PaletteClient | undefined;

/**
 * The TypeScript palette, checked by the language service in a module worker so that building it never blocks the page. The worker starts on first use and loads the declarations itself; one worker serves every editor, and a worker that stops is replaced by the next request.
 * @returns The service.
 */
export async function loadWorkerPalette(): Promise<PaletteService> {
  if (client === undefined) {
    const worker = new Worker(new URL("../worker/palette.worker.ts", import.meta.url), {
      type: "module",
    });
    const created = createPaletteClient(worker);
    // A worker whose script or one of its imports does not load, as after the site is updated under an open page, reports only an error event and never answers: every request waiting on it fails, and the next request starts a new worker.
    worker.addEventListener("error", (event) => {
      worker.terminate();
      client = undefined;
      created.fail(
        new Error(`the palette worker stopped${event.message === "" ? "" : `: ${event.message}`}`),
      );
    });
    client = created;
  }

  return Promise.resolve(client);
}
