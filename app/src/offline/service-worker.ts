import { SERVICE_WORKER_FILE } from "./paths.ts";

/** The last reason the service worker failed to install or register, until the next registration starts. Kept, not only announced, so a failure that lands before anything listens is still seen. */
let failure: string | undefined;
const listeners = new Set<(message: string) => void>();

function fail(message: string): void {
  failure = message;
  for (const listener of listeners) {
    listener(message);
  }
}

/**
 * The reason the service worker last failed to install or register.
 * @returns The reason, or nothing while no registration has failed since the last one began.
 */
export function installFailure(): string | undefined {
  return failure;
}

/**
 * Calls a function whenever the service worker fails to install or register.
 * @param listener - Receives the reason.
 * @param signal - Stops the calls when it aborts.
 */
export function onInstallFailure(listener: (message: string) => void, signal: AbortSignal): void {
  listeners.add(listener);
  signal.addEventListener(
    "abort",
    () => {
      listeners.delete(listener);
    },
    { once: true },
  );
}

/**
 * Notes that registering the service worker was rejected, such as when its script could not be fetched.
 * @param error - What the registration was rejected with.
 */
export function noteRegisterError(error: unknown): void {
  fail(
    `Registering the service worker failed: ${error instanceof Error ? error.message : String(error)}`,
  );
}

/**
 * Watches a registration's installing worker and notes when it ends as redundant, which is how a failed install shows: the browser discards the worker, and for a first install the registration with it, without raising an error anywhere else. A registration without any worker has already failed.
 * @param registration - The registration returned by registering the service worker.
 */
export function watchRegistration(registration: ServiceWorkerRegistration): void {
  const { installing } = registration;
  if (installing === null) {
    if (registration.waiting === null && registration.active === null) {
      fail("The service worker failed to install");
    }

    return;
  }
  installing.addEventListener("statechange", () => {
    if (installing.state === "redundant") {
      fail("The service worker failed to install");
    }
  });
}

/**
 * Registers the service worker again after a failure, at the address and scope the PWA plugin registers it at, so a first install that failed once gets another go without a reload.
 * @throws Error when the browser rejects the registration.
 */
export async function registerAgain(): Promise<void> {
  failure = undefined;
  const base = import.meta.env.BASE_URL;
  watchRegistration(
    await navigator.serviceWorker.register(`${base}${SERVICE_WORKER_FILE}`, { scope: base }),
  );
}
