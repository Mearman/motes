import { Button, Group } from "@mantine/core";
import { useEffect, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { noteRegisterError, watchRegistration } from "../offline/service-worker.ts";
import { log } from "../workbench/output-log.ts";

/** A new version waiting, and how to take it up or put it off. */
interface WaitingUpdate {
  readonly dismiss: () => void;
  readonly reload: () => void;
}

let waiting: WaitingUpdate | undefined;
const listeners = new Set<() => void>();

function setWaiting(next: WaitingUpdate | undefined): void {
  waiting = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** How often an open page asks whether a new version has been deployed, besides when it comes back into view or online. */
const UPDATE_CHECK_MS = 3_600_000;

/**
 * Asks the server for a new service worker whenever the page comes back into view or online, and hourly, so a page left open learns of a deployment without a reload.
 * @param registration - The service worker's registration.
 */
function checkForUpdates(registration: ServiceWorkerRegistration): void {
  const check = (): void => {
    if (navigator.onLine) {
      void registration.update();
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      check();
    }
  });
  globalThis.addEventListener("online", check);
  setInterval(check, UPDATE_CHECK_MS);
}

/**
 * Registers the service worker, tells the offline status when it fails to install or register so the app can try again, and tells the user, in the status bar where it covers nothing, when a new version is waiting. The new version never takes over by itself, so an update cannot interrupt a running simulation or experiment: it waits for the user's Reload. Whether the app works offline is the offline status's to say, since the service worker's own signal comes before the Python runtime is cached.
 */
export function useUpdateNotice(): void {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, registration) => {
      if (registration !== undefined) {
        watchRegistration(registration);
        checkForUpdates(registration);
      }
    },
    onRegisterError: noteRegisterError,
  });

  useEffect(() => {
    if (needRefresh) {
      log("info", "A new version is available. Reload from the status bar to use it.");
      setWaiting({
        dismiss: () => {
          setNeedRefresh(false);
        },
        reload: () => {
          void updateServiceWorker(true);
        },
      });
    } else {
      setWaiting(undefined);
    }
  }, [needRefresh, setNeedRefresh, updateServiceWorker]);
}

/**
 * The status bar's notice of a waiting new version, with its choices.
 * @returns The notice, or nothing while no version waits.
 */
export function UpdateStatus(): ReactElement | undefined {
  const update = useSyncExternalStore(subscribe, () => waiting);
  if (update === undefined) {
    return undefined;
  }

  return (
    <Group data-testid="update-prompt" gap={4} role="status" wrap="nowrap">
      <span>A new version is available.</span>
      <Button onClick={update.reload} size="compact-xs" variant="filled">
        Reload
      </Button>
      <Button color="gray" onClick={update.dismiss} size="compact-xs" variant="subtle">
        Dismiss
      </Button>
    </Group>
  );
}
