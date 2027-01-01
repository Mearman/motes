import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";

/** The narrowest phone the app is laid out for. */
const PHONE = { height: 568, width: 320 } as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 90_000;
/** The least room between a wrapped button's words and its top and bottom edges, in pixels. */
const ROOM_PX = 2;

/**
 * Run in the page: how many buttons hold words on more than one line, and one line for each whose words come closer to its top or bottom edge than the room.
 * It is page script, so it is written as text, outside this file's types.
 */
const WRAPPED = `(() => {
  let wrapped = 0;
  const tight = [];
  for (const button of document.querySelectorAll(".mantine-Button-root")) {
    const label = button.querySelector(".mantine-Button-label");
    const box = button.getBoundingClientRect();
    if (label === null || box.width === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(label);
    const rects = [...range.getClientRects()].filter((rect) => rect.height > 0);
    if (new Set(rects.map((rect) => Math.round(rect.top))).size < 2) continue;
    wrapped += 1;
    const room = Math.min(Math.min(...rects.map((rect) => rect.top)) - box.top, box.bottom - Math.max(...rects.map((rect) => rect.bottom)));
    if (room < ${String(ROOM_PX)}) tight.push(button.textContent + ": " + room.toFixed(1) + " px");
  }
  return { tight, wrapped };
})()`;

/** A link to predator-prey as a release with another template of it made it, which the app offers the current model in place of. */
async function linkFromAnotherRelease(): Promise<string> {
  const text = await encodeState(
    {
      engine: ENGINE_MAJOR_VERSION,
      model: { id: "predator-prey", kind: "id" },
      seed: 1,
      tick: 0,
      values: {},
      view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
    },
    deflateCodec,
    diskTemplates,
  );
  const [major, payload] = text.split(".");
  const state: unknown = JSON.parse(Buffer.from(String(payload), "base64url").toString());
  if (typeof state !== "object" || state === null) {
    throw new Error("the link's payload is not an object");
  }
  // An edit of the template (`d` of 2) at a version no release of it has, which is refused before the edit is read.
  const other = { ...state, b: "0000000000000000", d: 2 };

  return `/#/run/${String(major)}.${Buffer.from(JSON.stringify(other)).toString("base64url")}.AAAA`;
}

test("a button whose words wrap on the narrowest phone has room above and below them", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(await linkFromAnotherRelease());
  await expect(page.getByRole("link", { name: /^Open the current/u })).toBeVisible({
    timeout: OPEN_MS,
  });
  const found: unknown = await page.evaluate(WRAPPED);
  expect(found).toMatchObject({ tight: [] });
  // The check looked at a wrapped button, not at a page that has none.
  expect(found).not.toMatchObject({ wrapped: 0 });
});
