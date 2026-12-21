import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";

/** The types the app's files are served with; WebAssembly needs its own for the browser to compile it as it streams in. */
const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css",
  ".cur": "image/x-icon",
  ".gif": "image/gif",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".js": "text/javascript",
  ".json": "application/json",
  ".mjs": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".whl": "application/zip",
  ".zip": "application/zip",
};
const OK = 200;
const NOT_FOUND = 404;
const UNAVAILABLE = 503;

/** A static server for a built app, whose directory can be swapped for another build and whose network can be cut. */
export interface BuildServer {
  /** The address the app is served at, ending in `/`. */
  readonly origin: string;
  /** Serves another build from now on, as a deployment does. */
  serve: (directory: string) => void;
  /** Cuts every connection from now on, as when the network is gone: no request is answered. */
  cut: () => void;
  /** Answers the next request for this path with a server error, and every later one with the file, as a server does while a deployment is still settling. */
  failOnce: (path: string) => void;
  /** Answers every request for this path with its headers and a first byte and goes on answering, as a download that has not finished does, until the returned function ends them. */
  hold: (path: string) => () => void;
  /** Answers no request for this path until the returned function lets them through, and then each one with the file, as a server slow to send it does: a first install of the service worker, which precaches the file, is under way until then. */
  defer: (path: string) => () => void;
  /** The paths of the requests that reached the server after the cut, each one a request the service worker did not answer from its caches. */
  readonly refused: () => readonly string[];
  close: () => Promise<void>;
}

/**
 * Serves a built app from a directory on a free local port. Every response is sent with `no-cache`, so the browser revalidates the service worker and the pages and only the service worker's caches keep the app when the network is cut.
 * @param directory - The build to serve first.
 * @returns The server.
 */
export async function serveBuild(directory: string): Promise<BuildServer> {
  let root = directory;
  let cut = false;
  const refused: string[] = [];
  const failing = new Set<string>();
  const holding = new Map<string, Set<ServerResponse>>();
  const deferring = new Map<string, (() => void)[]>();
  const answer = (path: string, response: ServerResponse): void => {
    const file = normalize(join(root, path === "/" ? "index.html" : decodeURIComponent(path)));
    if (!file.startsWith(`${root}${sep}`)) {
      response.writeHead(NOT_FOUND).end();

      return;
    }
    readFile(file).then(
      (body) => {
        response
          .writeHead(OK, {
            "Cache-Control": "no-cache",
            "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
          })
          .end(body);
      },
      () => {
        response.writeHead(NOT_FOUND).end();
      },
    );
  };
  const server: Server = createServer((request, response) => {
    if (cut) {
      refused.push(request.url ?? "");
      request.socket.destroy();

      return;
    }
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const held = holding.get(path);
    if (held !== undefined) {
      response.writeHead(OK, { "Content-Type": "application/octet-stream" });
      response.write("x");
      held.add(response);

      return;
    }
    if (failing.delete(path)) {
      response.writeHead(UNAVAILABLE).end();

      return;
    }
    const deferred = deferring.get(path);
    if (deferred !== undefined) {
      deferred.push(() => {
        answer(path, response);
      });

      return;
    }
    answer(path, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the build server has no port");
  }

  return {
    failOnce: (path) => {
      failing.add(path);
    },
    hold: (path) => {
      const responses = new Set<ServerResponse>();
      holding.set(path, responses);

      return () => {
        holding.delete(path);
        for (const held of responses) {
          held.end("y");
        }
      };
    },
    defer: (path) => {
      const waiting: (() => void)[] = [];
      deferring.set(path, waiting);

      return () => {
        deferring.delete(path);
        for (const send of waiting.splice(0)) {
          send();
        }
      };
    },
    refused: () => [...refused],
    close: async () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      }),
    cut: () => {
      cut = true;
      server.closeAllConnections();
    },
    origin: `http://127.0.0.1:${String(address.port)}/`,
    serve: (next) => {
      root = next;
    },
  };
}
