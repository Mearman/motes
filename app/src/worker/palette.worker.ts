import { loadPaletteService, servePalette } from "@mearman/motes/blocks";
import { loadMotesApiTypes } from "../editor/api-types.ts";

// The TypeScript language service builds its program here, off the page's thread: the library declarations are fetched in this worker too, and each request replaces the ones still waiting.
servePalette(
  self,
  async () => loadPaletteService(await loadMotesApiTypes()),
  async () =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    }),
);
