import { describe, expect, it } from "vitest";
import {
  Tripwire,
  describeWorkerFailure,
  parseWorkerFailure,
} from "../e2e/support/worker-failures.ts";

/** Work that never settles, as a read of a worker in a crashed page never does. */
const NEVER = new Promise<never>(() => undefined);

describe("a page's wire", () => {
  it("fails a wait that never settles as soon as it trips, with the reason and the last console lines", async () => {
    const wire = new Tripwire();
    wire.log("[page log] before");
    const waiting = expect(wire.during(NEVER)).rejects.toThrow(
      /^the page crashed\nlast console lines:\n\[page log\] before$/u,
    );
    wire.trip("the page crashed");
    await waiting;
  });

  it("names every reason in the order they came, so a consequence reported first does not hide its cause", async () => {
    const wire = new Tripwire();
    wire.trip("the worker /entry.js ended");
    wire.trip("the page crashed");
    await expect(wire.during(NEVER)).rejects.toThrow(
      /^the worker \/entry\.js ended; then the page crashed$/u,
    );
  });

  it("fails a wait begun after it tripped, and lets work that finishes first through", async () => {
    const wire = new Tripwire();
    await expect(wire.during(Promise.resolve(1))).resolves.toBe(1);
    wire.trip("the worker ended");
    await expect(wire.during(NEVER)).rejects.toThrow(/^the worker ended$/u);
  });

  it("extends work that fails by itself with the console lines and the note that nothing failed visibly", async () => {
    const wire = new Tripwire();
    wire.log("[page warning] last");
    await expect(wire.during(Promise.reject(new Error("the poll ran out")))).rejects.toThrow(
      /^the poll ran out\nno worker or page failure was reported\nlast console lines:\n\[page warning\] last$/u,
    );
  });
});

describe("a worker's reported failure", () => {
  it("is described with the engine's message, or as the message-less event WebKit gives a failed load, or as a messageerror", () => {
    expect(
      describeWorkerFailure(
        parseWorkerFailure(
          JSON.stringify({
            filename: "http://x/entry.js",
            kind: "error",
            line: 3,
            message: "Error: boom",
            url: "/entry.js",
          }),
        ),
      ),
    ).toBe("the worker /entry.js failed: Error: boom at http://x/entry.js:3");
    expect(
      describeWorkerFailure(
        parseWorkerFailure(
          JSON.stringify({ filename: "", kind: "error", line: 0, message: "", url: "/entry.js" }),
        ),
      ),
    ).toMatch(/^the worker \/entry\.js fired an error event with no message/u);
    expect(
      describeWorkerFailure(
        parseWorkerFailure(JSON.stringify({ kind: "messageerror", url: "/entry.js" })),
      ),
    ).toMatch(/^the worker \/entry\.js was sent a message it could not deserialise/u);
  });

  it("is refused when the page sends something else", () => {
    expect(() => parseWorkerFailure("{}")).toThrow(/no worker failure/u);
    expect(() => parseWorkerFailure(JSON.stringify({ kind: "error", url: "/entry.js" }))).toThrow(
      /unknown form/u,
    );
  });
});
