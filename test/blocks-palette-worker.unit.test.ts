import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createPaletteClient,
  isPaletteReply,
  isPaletteRequest,
  loadPaletteService,
  PALETTE_PROTOCOL_VERSION,
  PaletteSupersededError,
  servePalette,
} from "../src/blocks/index.ts";
import type { ApiTypes, Palette, PaletteService } from "../src/blocks/index.ts";

const LIBRARY = join(import.meta.dirname, "..", "node_modules", "typescript", "lib");
const LIBRARY_FILE = /^lib\..*\.d\.ts$/;
/** Loading the library and checking a program against it is slow on a loaded machine. */
const CHECK_TIMEOUT_MS = 120_000;

const API: ApiTypes = {
  libraries: Object.fromEntries(
    readdirSync(LIBRARY)
      .filter((name) => LIBRARY_FILE.test(name))
      .map((name) => [name, readFileSync(join(LIBRARY, name), "utf8")]),
  ),
  modules: {},
};

/** A program with a member access, a type error and a call: a palette with entries and diagnostics. */
const PROGRAM = 'const names = ["a", "b"];\nconst count: number = "one";\nnames.';

/**
 * Lets the messages already queued be delivered, as a worker does between two requests.
 * @returns A promise that settles after a zero-length timeout.
 */
async function letMessagesArrive(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * A client and a server joined by a message channel, as a page and its worker are.
 * @param loadService - Loads the server's service.
 * @returns The client.
 */
function joined(
  loadService: () => Promise<PaletteService>,
): ReturnType<typeof createPaletteClient> {
  const { port1, port2 } = new MessageChannel();
  servePalette(port2, loadService, letMessagesArrive);
  port1.start();
  port2.start();

  return createPaletteClient(port1);
}

describe("palette protocol", () => {
  it(
    "gives over the channel the palette the service gives in process",
    async () => {
      const inProcess = await (await loadPaletteService(API)).paletteFor(PROGRAM);
      const client = joined(async () => loadPaletteService(API));
      const viaChannel = await client.serviceFor("a").paletteFor(PROGRAM);

      expect(viaChannel).toEqual(inProcess);
      expect(viaChannel.entries.length).toBeGreaterThan(0);
      expect(viaChannel.diagnostics.length).toBeGreaterThan(0);
    },
    CHECK_TIMEOUT_MS,
  );

  it("answers a request with the options it was sent", async () => {
    const seen: string[] = [];
    const service: PaletteService = {
      paletteFor: async (program, options) => {
        seen.push(`${program}@${String(options?.position)}:${options?.fileName ?? ""}`);

        return Promise.resolve({ diagnostics: [], entries: [] });
      },
    };
    const client = joined(async () => Promise.resolve(service));
    await client.serviceFor("a").paletteFor("a", { fileName: "/m.ts", position: 1 });

    expect(seen).toEqual(["a@1:/m.ts"]);
  });

  it("supersedes older requests: only the newest is checked and the others reject", async () => {
    const checked: string[] = [];
    const service: PaletteService = {
      paletteFor: async (program) => {
        checked.push(program);

        return Promise.resolve({ diagnostics: [], entries: [] });
      },
    };
    const client = joined(async () => Promise.resolve(service));
    const first = client.serviceFor("a").paletteFor("first");
    const second = client.serviceFor("a").paletteFor("second");
    const third = client.serviceFor("a").paletteFor("third");

    await expect(first).rejects.toBeInstanceOf(PaletteSupersededError);
    await expect(second).rejects.toBeInstanceOf(PaletteSupersededError);
    await expect(third).resolves.toEqual({ diagnostics: [], entries: [] });
    expect(checked).toEqual(["third"]);
  });

  it("skips a request the server has not started when a newer one reaches it", async () => {
    const checked: string[] = [];
    const channel = new MessageChannel();
    const service: PaletteService = {
      paletteFor: async (program) => {
        checked.push(program);

        return Promise.resolve({ diagnostics: [], entries: [] });
      },
    };
    servePalette(channel.port2, async () => Promise.resolve(service), letMessagesArrive);
    const replies: unknown[] = [];
    channel.port1.addEventListener("message", (event) => {
      replies.push(event.data);
    });
    channel.port1.start();
    channel.port2.start();
    for (const [id, program] of [
      [1, "old"],
      [2, "new"],
    ] as const) {
      channel.port1.postMessage({
        id,
        options: {},
        owner: "a",
        program,
        version: PALETTE_PROTOCOL_VERSION,
      });
    }
    await expect.poll(() => replies.length).toBe(2);

    expect(checked).toEqual(["new"]);
    expect(
      replies.map((reply) => (isPaletteReply(reply) ? reply.outcome.kind : "?")).toSorted(),
    ).toEqual(["palette", "superseded"]);
  });

  it("rejects a request whose service failed to load, and loads again for the next", async () => {
    let loads = 0;
    const client = joined(async () => {
      loads += 1;
      if (loads === 1) {
        return Promise.reject(new Error("the declarations did not load"));
      }

      return Promise.resolve({
        paletteFor: async (): Promise<Palette> => Promise.resolve({ diagnostics: [], entries: [] }),
      });
    });

    await expect(client.serviceFor("a").paletteFor("a")).rejects.toThrow(
      "the declarations did not load",
    );
    await expect(client.serviceFor("a").paletteFor("b")).resolves.toEqual({
      diagnostics: [],
      entries: [],
    });
  });

  it("rejects every waiting request when the channel fails", async () => {
    const { port1 } = new MessageChannel();
    const client = createPaletteClient(port1);
    const waiting = client.serviceFor("a").paletteFor("a");
    client.fail(new Error("the worker stopped"));

    await expect(waiting).rejects.toThrow("the worker stopped");
  });

  it("recognises only messages of its own version", () => {
    const request = {
      id: 1,
      options: {},
      owner: "a",
      program: "a",
      version: PALETTE_PROTOCOL_VERSION,
    };
    const reply = { id: 1, outcome: { kind: "superseded" }, version: PALETTE_PROTOCOL_VERSION };

    expect(isPaletteRequest(request)).toBe(true);
    expect(isPaletteRequest({ ...request, version: PALETTE_PROTOCOL_VERSION + 1 })).toBe(false);
    expect(isPaletteRequest({ ...request, program: 3 })).toBe(false);
    expect(isPaletteReply(reply)).toBe(true);
    expect(isPaletteReply({ ...reply, version: PALETTE_PROTOCOL_VERSION + 1 })).toBe(false);
    expect(isPaletteReply({ ...reply, outcome: { kind: "other" } })).toBe(false);
    expect(isPaletteReply({ ...reply, outcome: { kind: "palette", palette: {} } })).toBe(false);
  });

  it("supersedes only the earlier requests of the same owner", async () => {
    const checked: string[] = [];
    const service: PaletteService = {
      paletteFor: async (program) => {
        checked.push(program);

        return Promise.resolve({ diagnostics: [], entries: [] });
      },
    };
    const client = joined(async () => Promise.resolve(service));
    const one = client.serviceFor("one");
    const two = client.serviceFor("two");
    const first = one.paletteFor("one-first");
    const other = two.paletteFor("two-only");
    const second = one.paletteFor("one-second");

    await expect(first).rejects.toBeInstanceOf(PaletteSupersededError);
    await expect(other).resolves.toEqual({ diagnostics: [], entries: [] });
    await expect(second).resolves.toEqual({ diagnostics: [], entries: [] });
    expect(checked.toSorted()).toEqual(["one-second", "two-only"]);
  });

  it("fails a request sent in another protocol version instead of leaving it waiting", async () => {
    const channel = new MessageChannel();
    servePalette(channel.port2, async () => Promise.reject(new Error("unused")), letMessagesArrive);
    const replies: unknown[] = [];
    channel.port1.addEventListener("message", (event) => {
      replies.push(event.data);
    });
    channel.port1.start();
    channel.port2.start();
    channel.port1.postMessage({ id: 7, options: {}, owner: "a", program: "a", version: 0 });
    await expect.poll(() => replies.length).toBe(1);

    expect(replies[0]).toMatchObject({ id: 7, outcome: { kind: "failed" } });
  });

  it("fails every waiting request on a reply in another protocol version", async () => {
    const channel = new MessageChannel();
    const client = createPaletteClient(channel.port1);
    channel.port1.start();
    channel.port2.start();
    channel.port2.addEventListener("message", (event) => {
      const id: unknown = Reflect.get(Object(event.data), "id");
      channel.port2.postMessage({ id, outcome: { kind: "superseded" }, version: 0 });
    });
    const waiting = client.serviceFor("a").paletteFor("a");

    await expect(waiting).rejects.toThrow("protocol version");
  });
});
