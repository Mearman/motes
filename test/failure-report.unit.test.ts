import { describe, expect, it } from "vitest";
import { describeRefusal, withEvidence } from "../e2e/support/failure-report.ts";

/** More than the list reporter prints of a text attachment, so a description this long is cut short in the log if it is only attached. */
const LONG_LOG_LINES = 40;

describe("an answer that was not a success", () => {
  const url = "https://example.com/site/assets/index-AAAA1111.js";
  const status = 503;

  it("is described by its status, its file and what the host's edge says of itself", () => {
    const headers = {
      "content-type": "text/html",
      "x-github-request-id": "AAAA:BBBB",
      "x-served-by": "cache-one",
    };
    expect(describeRefusal({ headers, status, url })).toBe(
      `503 ${url} (x-served-by: cache-one, x-github-request-id: AAAA:BBBB)`,
    );
  });

  it("is described by its status and file alone when the host says nothing", () => {
    expect(describeRefusal({ headers: {}, status, url })).toBe(`503 ${url}`);
  });
});

describe("a failed wait that carries its evidence", () => {
  const status = "Not ready to work offline: https://motes.invalid/pyodide/motes.whl answered 503";
  const description = [
    `page state: ${JSON.stringify({ status })}`,
    ...Array.from(
      { length: LONG_LOG_LINES },
      (_, index) => `${String(index)} ms: worker installing`,
    ),
  ].join("\n");

  it("keeps the failure's own message and adds the whole description to it, however long", () => {
    const failure = new Error("expect(locator).toHaveAttribute(expected) failed");
    const reported = withEvidence(failure, "service worker install", description);
    expect(reported.message).toContain(failure.message);
    expect(reported.message).toContain(description);
    expect(reported.message).toContain(status);
    expect(reported.cause).toBe(failure);
  });

  it("names what the description is", () => {
    const reported = withEvidence(new Error("timed out"), "service worker install", description);
    expect(reported.message).toContain("service worker install:\n");
  });

  it("carries a failure that is not an Error by its text", () => {
    const reported = withEvidence("timed out", "service worker install", description);
    expect(reported.message).toContain("timed out");
    expect(reported.message).toContain(description);
  });
});
