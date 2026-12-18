import { contain } from "../runtime/contain.ts";
import { isDescribeRequest } from "../runtime/describe-protocol.ts";
import type { DescribeResponse, DescribeResult } from "../runtime/describe-protocol.ts";

/**
 * Describes a program: its definition, or the message of what it raised.
 * @param source - The program.
 * @returns The result.
 */
async function describe(source: string): Promise<DescribeResult> {
  try {
    // The engine instantiates its WebAssembly as it loads, so it is imported once the listener is in place: a module worker dispatches its messages as soon as its own evaluation starts, and a request that arrived during a static import would find no listener.
    const { describeProgram } = await import("../runtime/describe.ts");
    // The code is a link's: once the engine has loaded, nothing reaching past the worker stays in its reach.
    contain(globalThis);

    return { definition: await describeProgram(source), type: "described" };
  } catch (error) {
    return { message: error instanceof Error ? error.message : String(error), type: "failed" };
  }
}

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  const request = event.data;
  if (!isDescribeRequest(request)) {
    return;
  }
  void describe(request.source).then((result) => {
    const response: DescribeResponse = { id: request.id, result };
    self.postMessage(response);
  });
});
