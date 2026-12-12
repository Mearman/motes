import { createPaletteClient } from "@mearman/motes/blocks";
import type { PaletteClient, PaletteService } from "@mearman/motes/blocks";

let client: PaletteClient | undefined;

/**
 * Starts the worker that builds palettes and the client that talks to it.
 * @returns The client; a worker that stops fails the requests waiting on it and is replaced by the next request.
 */
function started(): PaletteClient {
  const worker = new Worker(new URL("../worker/palette.worker.ts", import.meta.url), {
    type: "module",
  });
  const created = createPaletteClient(worker);
  const stop = (why: string): void => {
    worker.terminate();
    // A late event of a worker already replaced must not discard the client that replaced it.
    if (client === created) {
      client = undefined;
    }
    created.fail(new Error(`the palette worker stopped${why === "" ? "" : `: ${why}`}`));
  };
  // A worker whose script or one of its imports does not load, as after the site is updated under an open page, reports only an error event and never answers.
  worker.addEventListener("error", (event) => {
    stop(event.message);
  });
  // A message the page cannot deserialise is never delivered as a message, so the requests waiting on its answer would hang.
  worker.addEventListener("messageerror", () => {
    stop("it sent a message the page could not read");
  });

  return created;
}

/**
 * The TypeScript palette, checked by the language service in a module worker so that building it never blocks the page. The worker starts on first use and loads the declarations itself; one worker serves every owner.
 * @param owner - Names the editor asking: a request supersedes only that owner's earlier ones.
 * @returns The service.
 */
export async function loadWorkerPalette(owner: string): Promise<PaletteService> {
  client ??= started();

  return Promise.resolve(client.serviceFor(owner));
}
