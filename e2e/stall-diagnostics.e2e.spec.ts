import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { LINUX_DUMPS } from "../scripts/browser-crash-reports.ts";
import { keepsCores } from "./support/hung-renderer.ts";
import type { Attaching, Diagnostics, PageReport } from "./support/stall-diagnostics.ts";
import { watchWorkers } from "./support/worker-failures.ts";
import { expect } from "@playwright/test";
import {
  DIAGNOSTICS_ATTACHMENT,
  attachIfFailed,
  diagnosedIn,
  observe,
  test,
} from "./support/stall-diagnostics.ts";

const ORIGIN = "http://stall.test";
/** How long the page's main thread is held in the test, in milliseconds: well past the stall threshold in every engine. */
const BUSY_MS = 300;
const STALL_FLOOR_MS = 100;
/** What a page says on its console just before it hangs. */
const HANGING = "the page is about to hang";

/**
 * The stall record of a page that answered.
 * @param diagnostics - What was collected.
 * @returns The record.
 */
function stallsOf(diagnostics: Readonly<Diagnostics>): NonNullable<PageReport["stalls"]> {
  const { page } = diagnostics;
  if ("unreadable" in page || page.stalls === null) {
    throw new Error(`the page gave no stall record: ${JSON.stringify(page)}`);
  }

  return page.stalls;
}

/**
 * The messages of each worker of a page that answered.
 * @param diagnostics - What was collected.
 * @returns The workers, in the order they started.
 */
function workersOf(diagnostics: Readonly<Diagnostics>): PageReport["workers"] {
  const { page } = diagnostics;
  if ("unreadable" in page) {
    throw new Error(`the page gave no account of its workers: ${page.unreadable}`);
  }

  return page.workers;
}

test("a page's diagnostics name a stalled main thread, a request that never answered and the service worker", async ({
  diagnostics,
  page,
}) => {
  await page.route(`${ORIGIN}/**`, async (route) => {
    if (new URL(route.request().url()).pathname === "/hang") {
      // Never answered: the request stays in flight.
      return;
    }
    await route.fulfill({ body: "<!doctype html><title>stall</title>", contentType: "text/html" });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate("void fetch('/hang')");
  // A task of the page's own, as the app's work is: a script the harness evaluates is not counted as a long task.
  await page.evaluate(
    `setTimeout(() => { const end = performance.now() + ${String(BUSY_MS)}; while (performance.now() < end); }, 0)`,
  );
  // Waits in the page, whose timers and observer report only once the stalled task has ended.
  await page.evaluate(`new Promise((resolve) => setTimeout(resolve, ${String(BUSY_MS * 2)}))`);

  const collected = await diagnostics.collect();

  expect(collected.pendingRequests.map((request) => request.url)).toEqual([`${ORIGIN}/hang`]);
  const stalls = stallsOf(collected);
  // Late ticks are kept in every engine, long tasks only where the engine has them.
  const seen = stalls.longTaskApi ? [...stalls.longTasks, ...stalls.lateTicks] : stalls.lateTicks;
  expect(Math.max(0, ...seen.map((entry) => entry.durationMs))).toBeGreaterThan(STALL_FLOOR_MS);
  expect(collected.page).toMatchObject({ serviceWorker: { supported: expect.any(Boolean) } });
  expect(collected.crashedAfterMs).toBeNull();
});

test("a page's diagnostics keep each request that failed, with the browser's reason, once it is no longer in flight", async ({
  diagnostics,
  page,
}) => {
  await page.route(`${ORIGIN}/**`, async (route) => {
    if (new URL(route.request().url()).pathname === "/broken.js") {
      await route.abort();

      return;
    }
    await route.fulfill({ body: "<!doctype html><title>stall</title>", contentType: "text/html" });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate("import('/broken.js').catch(() => undefined)");

  const collected = await diagnostics.collect();

  expect(collected.pendingRequests).toEqual([]);
  expect(collected.failedRequests).toEqual([
    {
      endedAfterMs: expect.any(Number),
      method: "GET",
      reason: expect.stringMatching(/./u),
      resourceType: "script",
      startedAfterMs: expect.any(Number),
      url: `${ORIGIN}/broken.js`,
    },
  ]);
});

test("a page's diagnostics say when its service worker ran and stopped, where the browser tells", async ({
  browserName,
  context,
  diagnostics,
  page,
}) => {
  await page.goto("/");
  await page.evaluate("navigator.serviceWorker.ready.then(() => undefined)");
  if (browserName !== "chromium") {
    expect((await diagnostics.collect()).serviceWorkerRuns).toBeNull();

    return;
  }
  const ran = async (): Promise<readonly string[]> =>
    ((await diagnostics.collect()).serviceWorkerRuns ?? []).map((run) => run.running);
  await expect.poll(ran).toContain("running");
  const session = await context.newCDPSession(page);
  await session.send("ServiceWorker.enable");
  await session.send("ServiceWorker.stopAllWorkers");
  // A worker is also stopped before it first runs, and one that a request of the page needs is started again at once, so the stop is looked for anywhere after the first run.
  await expect
    .poll(async () => {
      const runs = await ran();

      return runs.slice(runs.indexOf("running"));
    })
    .toContain("stopped");
});

test("a test that failed carries the diagnostics as an attachment, and one that passed carries none", async ({
  diagnostics,
}) => {
  const attached: { name: string; body: string }[] = [];
  const attach: Attaching["attach"] = async (name, options) => {
    attached.push({ body: String(options?.body), name });
    await Promise.resolve();
  };

  expect(
    await attachIfFailed({ attach, expectedStatus: "passed", status: "passed" }, diagnostics),
  ).toBe(false);
  expect(attached).toEqual([]);
  expect(
    await attachIfFailed({ attach, expectedStatus: "passed", status: "timedOut" }, diagnostics),
  ).toBe(true);
  expect(attached.map((attachment) => attachment.name)).toEqual([DIAGNOSTICS_ATTACHMENT]);
  expect(JSON.parse(attached[0]?.body ?? "")).toHaveProperty("pendingRequests");
  expect(JSON.parse(attached[0]?.body ?? "")).toHaveProperty("page");
});

test("a worker held in one task is reported as not answering and an idle one as answering, beside the page's console and errors", async ({
  context,
}) => {
  const watched = await context.newPage();
  const collector = await observe(watched);
  await watched.route(`${ORIGIN}/**`, async (route) => {
    await route.fulfill({ body: "<!doctype html><title>stall</title>", contentType: "text/html" });
  });
  const wire = await watchWorkers(watched);
  await watched.goto(`${ORIGIN}/`);
  // Two workers of one origin, one idle, which answers each message, and one held in a task until the page ends it, told apart in the report only by whether they answer. Both are sent a message once both are up. The held one never leaves its task by itself, so however long the runner takes between starting it and reading it, it cannot have answered.
  const up = await wire.during(
    watched.evaluate(`(() => {
    const start = (body) => new Worker(URL.createObjectURL(new Blob([body], { type: "text/javascript" })));
    const workers = [start("onmessage = () => { postMessage('answer'); }; postMessage('up');"), start("postMessage('up'); for (;;);")];
    globalThis.held = workers[1];
    const heard = (worker) => new Promise((resolve) => { worker.onmessage = (event) => { resolve(event.data); }; });
    return Promise.all(workers.map(heard)).then(async (up) => {
      const answer = heard(workers[0]);
      for (const worker of workers) worker.postMessage("asked");
      return [...up, await answer];
    });
  })()`),
  );
  expect(up).toEqual(["up", "up", "answer"]);
  // Once both workers are up, since the wire fails a wait at the page's first uncaught error.
  const thrown = watched.waitForEvent("pageerror");
  await watched.evaluate(`(() => {
    console.warn("the check's own message");
    setTimeout(() => { throw new Error("the check's own error"); }, 0);
  })()`);
  await thrown;

  try {
    const collected = await collector.collect();

    // Reading a page beside a worker held in a task leaves the page alive and answering.
    expect(collected.crashedAfterMs).toBeNull();
    const [idle, held, ...others] = workersOf(collected);
    // The page's clock at the read, against which a worker's last message says how long it has been silent.
    expect(collected.page).toMatchObject({ readMs: expect.any(Number) });
    expect(idle).toMatchObject({ posted: 1, postedSinceReceived: 0, received: 2 });
    expect(held).toMatchObject({ posted: 1, postedSinceReceived: 1, received: 1 });
    expect(others).toEqual([]);
    // The test's side names the same two workers, which it still can when the page answers nothing.
    expect(collected.workers).toHaveLength(2);
    expect(new Set(collected.workers)).toEqual(new Set([idle?.url, held?.url]));
    expect(collected.console).toContainEqual({ text: "the check's own message", type: "warning" });
    expect(collected.pageErrors).toContain("the check's own error");
  } finally {
    // Ended by the page that started it, so the check does not rely on closing the page to stop a worker that never yields.
    await watched.evaluate("globalThis.held.terminate()");
  }
});

test("a WebKit page that stops answering without crashing is ended so its stacks are kept, where the machine keeps them", async ({
  browserName,
  diagnostics,
  page,
}) => {
  await page.goto("/");
  // The hang is a task of the page's own, which a script the harness evaluates can run before, so the page says when it is about to hang and is read only then.
  const hanging = page.waitForEvent("console", (message) => message.text() === HANGING);
  await page.evaluate(
    `void setTimeout(() => { console.log(${JSON.stringify(HANGING)}); for (;;); }, 0)`,
  );
  await hanging;

  const { abortedForStacks, crashedAfterMs, page: read } = await diagnostics.collect();

  expect(read).toEqual({ unreadable: expect.stringContaining("did not answer") });
  // The page hung; the end it was given is not reported as a crash of its own.
  expect(crashedAfterMs).toBeNull();
  if (browserName !== "webkit" || !keepsCores()) {
    expect(abortedForStacks).toEqual([]);

    return;
  }
  expect(abortedForStacks).not.toEqual([]);
  const cores = readdirSync(LINUX_DUMPS);
  for (const pid of abortedForStacks) {
    const core = cores.filter((name) => name.includes(`.${String(pid)}.`));
    expect(core).toHaveLength(1);
    // Removed, so a job that fails on another check does not report this one's.
    rmSync(join(LINUX_DUMPS, String(core[0])));
  }
});

test("work that throws in a page of a check's own attaches that page's diagnostics", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const collector = await observe(page);
    await expect(
      diagnosedIn(collector, async () => {
        await Promise.resolve();
        throw new Error("the work failed");
      }),
    ).rejects.toThrow("the work failed");
    expect(testInfo.attachments.map((attachment) => attachment.name)).toEqual([
      DIAGNOSTICS_ATTACHMENT,
    ]);
  } finally {
    await context.close();
  }
});
