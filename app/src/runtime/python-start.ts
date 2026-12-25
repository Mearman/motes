/** How the engines word a download that failed: Chromium "Failed to fetch", Firefox "NetworkError when attempting to fetch resource" and WebKit "Load failed", and for a module "Failed to fetch dynamically imported module", "error loading dynamically imported module" and "Importing a module script failed". */
const NOT_DOWNLOADED =
  /failed to fetch|networkerror|load failed|dynamically imported module|importing a module script failed/iu;

/**
 * What a worker that runs Python says when Python did not start: that it could not be downloaded, which the reader can act on, or else the error as it is.
 * @param error - What stopped the start.
 * @returns The sentence.
 */
export function pythonStartFailure(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);

  return NOT_DOWNLOADED.test(reason)
    ? "Python could not be downloaded. Check the connection and run again."
    : `Python did not start: ${reason}`;
}
