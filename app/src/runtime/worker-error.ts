/**
 * What a worker's error event says, to put after what the page says of the worker: an error it threw has a message, and a script of it that did not load has none.
 * @param event - The event.
 * @returns A colon and the message, or nothing.
 */
export function workerErrorDetail(event: Event): string {
  return event instanceof ErrorEvent && event.message !== "" ? `: ${event.message}` : "";
}
