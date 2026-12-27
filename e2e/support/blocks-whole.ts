import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

/** What the page shows of one blocks workspace. */
export interface BlocksHost {
  /** How many blocks are drawn on the workspace. */
  readonly blocks: number;
  /** The workspace's `data-drawing` marker: "true" while a document is drawn in steps and hidden, "rest" while the hats below its first screen are drawn, "false" once it is whole, absent before the view has started. */
  readonly drawing: string | null;
  /** Whether the workspace takes no input. */
  readonly inert: boolean;
  /** Whether the toolbox is drawn in it. */
  readonly toolbox: boolean;
  /** Its computed `visibility`. */
  readonly visibility: string;
}

/** What the page shows of the source editor's blocks. */
export interface BlocksSnapshot {
  /** The blocks workspaces on the page. */
  readonly hosts: readonly BlocksHost[];
  /** The source editors on the page. */
  readonly editors: readonly BlocksEditor[];
}

/** What the page shows of one source editor. */
export interface BlocksEditor {
  /** Whether it has measured itself, before which it draws no view. */
  readonly measured: boolean;
  /** Whether it is on screen: on a phone the model pane covers it, it is never measured and no view is drawn. */
  readonly shown: boolean;
}

/** Whether the blocks are whole, or the first thing that says they are not. */
export type BlocksVerdict =
  { readonly whole: true } | { readonly whole: false; readonly reason: string };

/**
 * Judges whether the blocks on a page are whole enough to be photographed or read: every workspace has finished its stepped draw, is shown and takes input, and holds a drawn block and its toolbox. An editor that shows no blocks workspace, with the code in its place, is whole once it has been measured.
 * @param snapshot - What the page shows.
 * @returns Whether the blocks are whole, and when not, why.
 */
export function blocksVerdict(snapshot: BlocksSnapshot): BlocksVerdict {
  if (snapshot.editors.some((editor) => editor.shown && !editor.measured)) {
    return {
      reason: "the source editor has not been measured, so it has drawn no view",
      whole: false,
    };
  }
  for (const host of snapshot.hosts) {
    if (host.drawing !== "false") {
      return {
        reason: `a blocks workspace has not finished its draw (data-drawing is ${String(host.drawing)})`,
        whole: false,
      };
    }
    if (host.visibility === "hidden" || host.inert) {
      return { reason: "a blocks workspace is hidden or takes no input", whole: false };
    }
    if (host.blocks === 0) {
      return { reason: "a blocks workspace has no drawn block", whole: false };
    }
    if (!host.toolbox) {
      return { reason: "a blocks workspace has no toolbox", whole: false };
    }
  }

  return { whole: true };
}

/** Run in the page: the state of each blocks workspace. It is page script, so it is written as text, outside this file's types. */
const READ_BLOCKS = `(() => ({
  hosts: [...document.querySelectorAll('div[role="region"][aria-label="Block workspace"]')].map((host) => ({
    blocks: host.querySelectorAll(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas .blocklyBlock").length,
    drawing: host.getAttribute("data-drawing"),
    inert: host.inert,
    toolbox: host.querySelector(".blocklyToolbox") !== null,
    visibility: getComputedStyle(host).visibility,
  })),
  editors: [...document.querySelectorAll('div[role="region"][aria-label="Model editor"]')].map((editor) => ({
    measured: editor.getAttribute("data-measured") === "true",
    shown: editor.checkVisibility(),
  })),
}))()`;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHost(value: unknown): value is BlocksHost {
  return (
    isRecord(value) &&
    typeof value.blocks === "number" &&
    (typeof value.drawing === "string" || value.drawing === null) &&
    typeof value.inert === "boolean" &&
    typeof value.toolbox === "boolean" &&
    typeof value.visibility === "string"
  );
}

function isEditor(value: unknown): value is BlocksEditor {
  return isRecord(value) && typeof value.measured === "boolean" && typeof value.shown === "boolean";
}

function isSnapshot(value: unknown): value is BlocksSnapshot {
  return (
    isRecord(value) &&
    Array.isArray(value.editors) &&
    value.editors.every(isEditor) &&
    Array.isArray(value.hosts) &&
    value.hosts.every(isHost)
  );
}

/**
 * Reads what the page shows of its blocks.
 * @param page - The page.
 * @returns The snapshot.
 * @throws Error when the page script returns something that is not a snapshot.
 */
async function readBlocks(page: Page): Promise<BlocksSnapshot> {
  const read: unknown = await page.evaluate(READ_BLOCKS);
  if (!isSnapshot(read)) {
    throw new Error(`the blocks could not be read: ${JSON.stringify(read)}`);
  }

  return read;
}

/**
 * Waits until the blocks on the page are whole (see {@link blocksVerdict}): a page marked source-ready is not enough, as its document has loaded but its blocks are drawn a hat at a time, those below the first screen after it shows.
 * @param page - The page.
 * @param timeoutMs - How long to wait before failing, which only guards against a hang.
 * @throws Error when the blocks are not whole in that time, naming what was missing.
 */
export async function waitForBlocksWhole(page: Page, timeoutMs: number): Promise<void> {
  await expect
    .poll(async () => blocksVerdict(await readBlocks(page)), {
      message: "the blocks are whole",
      timeout: timeoutMs,
    })
    .toEqual({ whole: true });
}
