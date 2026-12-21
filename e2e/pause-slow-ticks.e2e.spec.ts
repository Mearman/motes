import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least time each tick of the run takes: every task the runner's worker sets a timer for first holds the worker this long, so a tick takes far longer than a request's round trip to the worker on any machine. */
const TICK_MS = 300;
/** The ticks one frame draws at the top speed: the runner draws at most 60 frames a second, and the slider's top speed is 240 ticks a second. */
const TICKS_PER_FRAME = 4;
/** The frames the run draws before the check pauses it. */
const FRAMES_PLAYED = 2;
/** How many frames' time the check watches the paused run for: a run that went on would have drawn this many more. */
const FRAMES_WATCHED = 3;

/**
 * Put before the runner's worker script: every timer the worker sets holds the worker for `TICK_MS` before its callback runs. The runner computes the ticks of a playing run in its timers, so each tick takes at least that long whatever the machine, as a tick of a large world does on a slow one.
 */
const SLOW_TICKS = `
{
  const setTimer = globalThis.setTimeout.bind(globalThis);
  globalThis.setTimeout = (callback, delay, ...rest) => setTimer(() => {
    const until = performance.now() + ${String(TICK_MS)};
    while (performance.now() < until) {}
    callback(...rest);
  }, delay);
}
`;

/**
 * Run in the page before the app: records the run controls' play button, the status bar's run state and the tick each time any of them changes, for the check to read the whole sequence the page went through, however briefly it showed each state.
 */
const RECORD_RUN_STATES = `
(() => {
  const states = [];
  Object.defineProperty(globalThis, "motesRunStates", { value: states });
  const read = () => {
    const button = document.querySelector('[role="toolbar"][aria-label="Run controls"] button');
    const footer = document.querySelector('footer[aria-label="Status bar"]');
    const tick = /Tick (\\d+)/u.exec(document.querySelector('[data-testid="metrics"]')?.textContent ?? "");
    const run = /^(Playing|Paused)/u.exec(footer?.textContent?.trim() ?? "");
    return { button: button?.getAttribute("aria-label") ?? null, run: run?.[1] ?? null, tick: tick === null ? null : Number(tick[1]) };
  };
  const record = () => {
    const next = read();
    const last = states.at(-1);
    if (last === undefined || last.button !== next.button || last.run !== next.run || last.tick !== next.tick) {
      states.push(next);
    }
  };
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver(record).observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true });
  });
})();
`;

/** What the page showed at one moment: the play button's name, the status bar's run state and the tick. */
interface RunState {
  readonly button: string | null;
  readonly run: string | null;
  readonly tick: number | null;
}

function isRunState(value: unknown): value is RunState {
  return (
    typeof value === "object" &&
    value !== null &&
    "button" in value &&
    "run" in value &&
    "tick" in value
  );
}

test("a run whose ticks are slow says it plays from the press of Play, and once paused stays paused at its tick", async ({
  page,
}) => {
  // Whether the runner's worker was served slowed: without it the check would not show a slow run at all.
  let slowed = false;
  await page.route("**/assets/runner.worker-*.js", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ body: SLOW_TICKS + (await response.text()), response });
    slowed = true;
  });
  await page.addInitScript(RECORD_RUN_STATES);
  await page.goto("./#/model/life");
  const toolbar = page.getByRole("toolbar", { name: "Run controls" });
  await expect(toolbar.getByRole("button", { name: "Step" })).toBeEnabled({ timeout: OPEN_MS });
  expect(slowed).toBe(true);
  const states = async (): Promise<RunState[]> => {
    const seen: unknown = await page.evaluate("globalThis.motesRunStates");

    return Array.isArray(seen) ? seen.filter(isRunState) : [];
  };

  // At the top speed a frame draws several ticks, so the pause comes while the worker is part way through a frame's ticks.
  await toolbar.getByRole("slider", { name: "Speed" }).focus();
  await page.keyboard.press("End");
  const beforePlay = (await states()).length;
  await toolbar.getByRole("button", { name: "Play" }).click();
  await expect
    .poll(async () => (await states()).at(-1)?.tick, { timeout: OPEN_MS })
    .toBeGreaterThanOrEqual(FRAMES_PLAYED * TICKS_PER_FRAME);
  const beforePause = (await states()).length;
  await toolbar.getByRole("button", { name: "Pause" }).click();
  await expect(toolbar.getByRole("button", { name: "Play" })).toBeVisible({ timeout: OPEN_MS });
  await expect(page.getByRole("contentinfo", { name: "Status bar" })).toContainText("Paused");
  // The worker would have drawn this many frames had the run gone on.
  await page.waitForTimeout(FRAMES_WATCHED * TICKS_PER_FRAME * TICK_MS);

  const seen = await states();
  const played = seen.slice(beforePlay, beforePause);
  // Every tick drawn while playing is drawn with the button that pauses: the page never shows the run paused while it plays, where a press of the button would ask for another play.
  expect(played.filter((state) => state.tick !== 0 && state.button !== "Pause")).toEqual([]);
  const after = seen.slice(beforePause);
  const stopped = after.findIndex((state) => state.button === "Play");
  expect(stopped).toBeGreaterThanOrEqual(0);
  const settled = after.slice(stopped);
  const pausedTick = settled[0]?.tick;
  // From the frame that answers the pause on, the button offers Play, the status bar never says the run plays again, and the tick stays where the run stopped.
  expect(settled.filter((state) => state.button !== "Play" || state.tick !== pausedTick)).toEqual(
    [],
  );
  const pausedRun = settled.findIndex((state) => state.run === "Paused");
  expect(pausedRun).toBeGreaterThanOrEqual(0);
  expect(settled.slice(pausedRun).filter((state) => state.run !== "Paused")).toEqual([]);
});
