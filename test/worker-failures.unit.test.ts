import { describe, expect, it } from "vitest";
import {
  Tripwire,
  describeWorkerFailure,
  parseWorkerFailure,
} from "../e2e/support/worker-failures.ts";

/** Work that never settles, as a read of a worker in a crashed page never does. */
const NEVER = new Promise<never>(() => undefined);

describe("a page's wire", () => {
  it("fails a wait that never settles as soon as it trips, with the first reason and the last console lines", async () => {
    const wire = new Tripwire();
    wire.log("[page log] before");
    const waiting = expect(wire.during(NEVER)).rejects.toThrow(
      /^the page crashed\nlast console lines:\n\[page log\] before$/u,
    );
    wire.trip("the page crashed");
    wire.trip("the page closed");
    await waiting;
  });

  it("fails a wait begun after it tripped, and lets work that finishes first through", async () => {
    const wire = new Tripwire();
    await expect(wire.during(Promise.resolve(1))).resolves.toBe(1);
    wire.trip("the worker ended");
    await expect(wire.during(NEVER)).rejects.toThrow(/^the worker ended$/u);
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
