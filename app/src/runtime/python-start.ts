/** How the engines word a download that failed: Chromium "Failed to fetch", Firefox "NetworkError when attempting to fetch resource" and WebKit "Load failed", and for a module "Failed to fetch dynamically imported module", "error loading dynamically imported module" and "Importing a module script failed". */
const NOT_DOWNLOADED =
  /failed to fetch|networkerror|load failed|dynamically imported module|importing a module script failed/iu;

/** What stopped Python when a file of it did not arrive. */
export const PYTHON_NOT_DOWNLOADED = "Python could not be downloaded";

function isDownloadFailure(error: unknown): boolean {
  return NOT_DOWNLOADED.test(error instanceof Error ? error.message : String(error));
}

/**
 * What a worker that runs Python says when Python did not start: that it could not be downloaded, which the reader can act on, or else the error as it is.
 * @param error - What stopped the start.
 * @returns The sentence.
 */
export function pythonStartFailure(error: unknown): string {
  return isDownloadFailure(error)
    ? `${PYTHON_NOT_DOWNLOADED}. Check the connection and run again.`
    : `Python did not start: ${error instanceof Error ? error.message : String(error)}`;
}

/**
 * Keeps a worker's failed downloads out of the browser's list of uncaught errors. Pyodide fetches its files side by side and waits for them in turn, so once one has failed nothing waits for the others; the start already fails with the first, and says so on the page. Any other rejection stays uncaught.
 * @param worker - The worker's global scope.
 */
export function expectFailedDownloads(worker: Readonly<EventTarget>): void {
  worker.addEventListener("unhandledrejection", (event) => {
    if ("reason" in event && isDownloadFailure(event.reason)) {
      event.preventDefault();
    }
  });
}
