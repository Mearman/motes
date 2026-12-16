import type { OfflineState, PreparationOutcome } from "./offline-cache.ts";

/** How many times the app tries to get ready for offline use, installing the service worker and caching every file, before it stops and leaves the retry to the user. */
export const INSTALL_ATTEMPTS = 5;
/** The pause after the first failed attempt; each later pause doubles, so the app backs off from a server that is still settling. */
export const INSTALL_RETRY_BASE_MS = 2_000;

/**
 * How long to wait after a failed attempt.
 * @param attempt - The attempt that failed, counting from one.
 * @returns The pause in milliseconds.
 */
export function retryPause(attempt: number): number {
  return INSTALL_RETRY_BASE_MS * 2 ** (attempt - 1);
}

/** What retrying the preparation needs. */
export interface InstallRetry {
  /** Prepares the app for offline use once, as `prepareOffline` does. */
  readonly attempt: () => Promise<PreparationOutcome>;
  /** Registers the service worker again; rejects when the browser refuses the registration. */
  readonly reinstall: () => Promise<void>;
  /** Settles after a pause of this many milliseconds. */
  readonly pause: (milliseconds: number) => Promise<void>;
  readonly report: (state: OfflineState) => void;
}

/**
 * Registers the service worker again.
 * @param retry - What retrying needs.
 * @returns The failure when the browser refuses the registration, and nothing when it accepts it.
 */
async function reinstalled(retry: InstallRetry): Promise<PreparationOutcome | undefined> {
  try {
    await retry.reinstall();

    return undefined;
  } catch (error) {
    return {
      kind: "not-installed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Prepares the app for offline use, retrying after a growing pause whenever an attempt stops short, up to `INSTALL_ATTEMPTS` attempts, then reports `failed`, which the user's own retry starts again from. The service worker is registered again only after it failed to install; after a file could not be cached the installed worker is kept and the next attempt fetches what is still missing.
 * @param retry - What it runs and where it reports.
 * @param reinstallFirst - Whether the service worker is already gone, so the first attempt starts by registering it.
 * @returns Whether the service worker installed, which is so when the last failure was a file that could not be cached.
 */
export async function installWithRetries(
  retry: InstallRetry,
  reinstallFirst: boolean,
): Promise<boolean> {
  const run = async (attempt: number, reinstall: boolean): Promise<boolean> => {
    const refused = reinstall ? await reinstalled(retry) : undefined;
    const outcome = refused ?? (await retry.attempt());
    if (outcome.kind === "finished") {
      return true;
    }
    const installed = outcome.kind === "not-cached";
    if (attempt === INSTALL_ATTEMPTS) {
      retry.report({ kind: "failed", message: outcome.message });

      return installed;
    }
    retry.report({
      attempt,
      attempts: INSTALL_ATTEMPTS,
      kind: "retrying",
      message: outcome.message,
    });
    await retry.pause(retryPause(attempt));

    return run(attempt + 1, !installed);
  };

  return run(1, reinstallFirst);
}
