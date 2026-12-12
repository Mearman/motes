import type { Palette, PaletteOptions, PaletteService } from "./palette.ts";

/** The version of the messages a palette client and server exchange; a message of another version is not understood, so a page and a worker built apart fail loudly instead of misreading each other. */
export const PALETTE_PROTOCOL_VERSION = 1;

/**
 * A request for the palette at a position of a program.
 */
export interface PaletteRequest {
  readonly version: typeof PALETTE_PROTOCOL_VERSION;
  /** Names the request, so its reply is matched to it. */
  readonly id: number;
  readonly program: string;
  readonly options: PaletteOptions;
}

/**
 * How a request ended: with its palette, passed over for a newer request, or failed.
 */
export type PaletteOutcome =
  | { readonly kind: "palette"; readonly palette: Palette }
  | { readonly kind: "superseded" }
  | { readonly kind: "failed"; readonly message: string };

/**
 * The server's answer to a request.
 */
export interface PaletteReply {
  readonly version: typeof PALETTE_PROTOCOL_VERSION;
  readonly id: number;
  readonly outcome: PaletteOutcome;
}

/**
 * The part of a message port the palette protocol uses: a dedicated worker, its global scope and a `MessagePort` all have it.
 */
export interface PaletteChannel {
  readonly postMessage: (message: unknown) => void;
  readonly addEventListener: (
    type: "message",
    listener: (event: { readonly data: unknown }) => void,
  ) => void;
}

/**
 * A palette service whose requests can be failed all at once, for a channel that breaks.
 */
export interface PaletteClient extends PaletteService {
  /**
   * Rejects every request still waiting.
   * @param reason - Why the channel is no longer answering.
   */
  readonly fail: (reason: Error) => void;
}

/**
 * Rejection of a request that a newer request replaced before it was answered.
 */
export class PaletteSupersededError extends Error {
  public constructor() {
    super("the palette request was superseded by a newer one");
    this.name = "PaletteSupersededError";
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/**
 * Whether a message is a palette request of this protocol version.
 * @param value - The message.
 * @returns Whether it carries the version, a number id, a program and options.
 */
export function isPaletteRequest(value: unknown): value is PaletteRequest {
  return (
    isRecord(value) &&
    value.version === PALETTE_PROTOCOL_VERSION &&
    typeof value.id === "number" &&
    typeof value.program === "string" &&
    isRecord(value.options)
  );
}

function isPaletteOutcome(value: unknown): value is PaletteOutcome {
  if (!isRecord(value)) {
    return false;
  }
  switch (value.kind) {
    case "palette": {
      const palette = value.palette;

      return (
        isRecord(palette) && Array.isArray(palette.entries) && Array.isArray(palette.diagnostics)
      );
    }
    case "superseded":
      return true;
    case "failed":
      return typeof value.message === "string";
    default:
      return false;
  }
}

/**
 * Whether a message is a reply of this protocol version.
 * @param value - The message.
 * @returns Whether it carries the version, a number id and an outcome.
 */
export function isPaletteReply(value: unknown): value is PaletteReply {
  return (
    isRecord(value) &&
    value.version === PALETTE_PROTOCOL_VERSION &&
    typeof value.id === "number" &&
    isPaletteOutcome(value.outcome)
  );
}

/**
 * Answers palette requests arriving on a channel with a service, one at a time. Requests that arrive while one is being checked wait, and only the newest of them is checked: each older one is answered as superseded, since the editor shows only the newest source's palette.
 * @param channel - Where requests arrive and replies go: a worker's global scope.
 * @param loadService - Loads the service on the first request; a failed load is tried again by the next request.
 * @param letMessagesArrive - Settles once the messages already waiting in the host's queue have been delivered, such as after a zero-length timeout; the library has no timers of its own to wait with.
 */
export function servePalette(
  channel: PaletteChannel,
  loadService: () => Promise<PaletteService>,
  letMessagesArrive: () => Promise<void>,
): void {
  const waiting: PaletteRequest[] = [];
  let service: Promise<PaletteService> | undefined;
  let draining = false;
  const reply = (id: number, outcome: PaletteOutcome): void => {
    channel.postMessage({ id, outcome, version: PALETTE_PROTOCOL_VERSION });
  };
  // A load that fails is forgotten, so the next request loads again.
  const serviceLoaded = async (): Promise<PaletteService> => {
    service ??= loadService().catch(async (error: unknown) => {
      service = undefined;

      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    });

    return service;
  };
  const answer = async (request: PaletteRequest): Promise<void> => {
    try {
      const palette = await (await serviceLoaded()).paletteFor(request.program, request.options);
      reply(request.id, { kind: "palette", palette });
    } catch (error: unknown) {
      reply(request.id, {
        kind: "failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
  // Checks the newest waiting request and answers the older ones as superseded, then looks again: messages that arrived during the check are only delivered once the host's queue is let run.
  const drain = async (): Promise<void> => {
    await letMessagesArrive();
    const newest = waiting.pop();
    if (newest === undefined) {
      draining = false;

      return;
    }
    for (const older of waiting.splice(0)) {
      reply(older.id, { kind: "superseded" });
    }
    await answer(newest);
    await drain();
  };
  channel.addEventListener("message", (event) => {
    if (!isPaletteRequest(event.data)) {
      return;
    }
    waiting.push(event.data);
    if (!draining) {
      draining = true;
      void drain();
    }
  });
}

/**
 * A palette service that sends each request over a channel to {@link servePalette}. A request replaces every one still waiting, which rejects with {@link PaletteSupersededError}.
 * @param channel - Where replies arrive and requests go: a worker.
 * @returns The service.
 */
export function createPaletteClient(channel: PaletteChannel): PaletteClient {
  interface Waiting {
    readonly resolve: (palette: Palette) => void;
    readonly reject: (reason: Error) => void;
  }
  const pending = new Map<number, Waiting>();
  let next = 0;
  channel.addEventListener("message", (event) => {
    if (!isPaletteReply(event.data)) {
      return;
    }
    const { id, outcome } = event.data;
    const waiting = pending.get(id);
    pending.delete(id);
    if (waiting === undefined) {
      return;
    }
    switch (outcome.kind) {
      case "palette":
        waiting.resolve(outcome.palette);
        break;
      case "superseded":
        waiting.reject(new PaletteSupersededError());
        break;
      case "failed":
        waiting.reject(new Error(outcome.message));
        break;
    }
  });

  return {
    fail: (reason) => {
      const waiting = [...pending.values()];
      pending.clear();
      for (const request of waiting) {
        request.reject(reason);
      }
    },
    paletteFor: async (program, options = {}) =>
      new Promise<Palette>((resolve, reject) => {
        for (const older of pending.values()) {
          older.reject(new PaletteSupersededError());
        }
        pending.clear();
        next += 1;
        pending.set(next, { reject, resolve });
        channel.postMessage({ id: next, options, program, version: PALETTE_PROTOCOL_VERSION });
      }),
  };
}
