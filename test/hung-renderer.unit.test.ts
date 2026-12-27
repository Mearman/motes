import { describe, expect, it } from "vitest";
import { descendantsNamed, parseProcess } from "../e2e/support/hung-renderer.ts";

const WEB = "WPEWebProcess";

describe("a process the kernel lists", () => {
  it("is read with its name and parent, whatever the name holds", () => {
    expect(parseProcess(`41 (${WEB}) S 7 41 41 0 -1`)).toEqual({ name: WEB, parent: 7, pid: 41 });
    expect(parseProcess("42 (a (b) c) R 41 42 42 0 -1")).toEqual({
      name: "a (b) c",
      parent: 41,
      pid: 42,
    });
  });

  it("is nothing when the line is of another form", () => {
    expect(parseProcess("")).toBeUndefined();
  });
});

describe("the page processes of a test worker", () => {
  const worker = 10;
  const otherWorker = 20;
  const browser = 11;
  const otherBrowser = 21;
  const page = 12;
  const secondPage = 14;
  const otherPage = 22;
  const processes = [
    { name: "node", parent: 1, pid: worker },
    { name: "node", parent: 1, pid: otherWorker },
    { name: "MiniBrowser", parent: worker, pid: browser },
    { name: "WPENetworkProcess", parent: browser, pid: 13 },
    { name: "MiniBrowser", parent: otherWorker, pid: otherBrowser },
    { name: WEB, parent: browser, pid: page },
    { name: WEB, parent: browser, pid: secondPage },
    { name: WEB, parent: otherBrowser, pid: otherPage },
  ];

  it("are those its own browser started, and not another worker's", () => {
    expect(descendantsNamed(processes, worker, WEB)).toEqual([page, secondPage]);
    expect(descendantsNamed(processes, otherWorker, WEB)).toEqual([otherPage]);
  });

  it("are none when it started no browser", () => {
    expect(descendantsNamed([], worker, WEB)).toEqual([]);
  });
});
