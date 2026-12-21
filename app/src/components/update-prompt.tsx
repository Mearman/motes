import { Button, Group } from "@mantine/core";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { noteRegisterError, watchRegistration } from "../offline/service-worker.ts";
import { log } from "../workbench/output-log.ts";
import { activationWaitMs } from "./update-wait.ts";

/** A new version waiting, and how to take it up or put it off. */
interface WaitingUpdate {
  readonly dismiss: () => void;
  readonly reload: () => void;
}

/** Where the update is: waiting for the user, taken and waiting for the browser to activate it (it does so only once the service worker in use has no request left to answer), or taken and not activated within the wait, which leaves a plain reload to the user. */
type UpdatePhase = "applying" | "stalled" | "waiting";

/** The waiting version and where it is. */
interface UpdateState {
  readonly phase: UpdatePhase;
  readonly update: WaitingUpdate;
}

/** How long the notice waits for the browser to activate the new version, from the largest file the service worker answers. */
const ACTIVATION_WAIT_MS = activationWaitMs(
  Math.max(...__MOTES_PYTHON_RUNTIME__.files.map((file) => file.bytes)),
);

let state: UpdateState | undefined;
const listeners = new Set<() => void>();

function setState(next: UpdateState | undefined): void {
  state = next;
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

/** What the notice reads of the service worker's registration: whether it holds a worker waiting, and one active. */
interface Workers {
  readonly active: object | null;
  readonly waiting: object | null;
}

/**
 * Whether a new version waits to replace the one the page runs: the registration holds a worker waiting beside an active one, and a worker controls the page.
 *
 * The plugin's flag alone does not say so. It is set when a worker is found waiting, and a worker waits for a moment in every first install, between installing and activating: Firefox resolves the registration a page reloaded during the first install makes only once that install has ended, with the worker still waiting, and the plugin then sets the flag; the worker activates and claims the page before the notice is drawn, so the page is controlled by then, and only the registration shows that no older version was ever active. A worker left waiting beside a page that none controls is no new version either, as the page runs nothing old.
 * @param registration - The service worker's registration.
 * @returns True when a new version waits.
 */
function newVersionWaits(registration: Workers): boolean {
  return (
    registration.waiting !== null &&
    registration.active !== null &&
    navigator.serviceWorker.controller !== null
  );
}

/**
 * Registers the service worker, tells the offline status when it fails to install or register so the app can try again, and tells the user, in the status bar where it covers nothing, when a new version is waiting. The new version never takes over by itself, so an update cannot interrupt a running simulation or experiment: it waits for the user's Reload. Whether the app works offline is the offline status's to say, since the service worker's own signal comes before the Python runtime is cached.
 */
export function useUpdateNotice(): void {
  const [registered, setRegistered] = useState<Workers>();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, registration) => {
      if (registration !== undefined) {
        setRegistered(registration);
        watchRegistration(registration);
        checkForUpdates(registration);
      }
    },
    onRegisterError: noteRegisterError,
  });

  useEffect(() => {
    // The plugin sets the flag for a worker already waiting when the page registers a moment before it hands over the registration, so the flag is read once the registration is known.
    if (registered === undefined) {
      return;
    }
    // A flag set for a worker that replaces nothing, as a first install sets it, is cleared, so the waiting worker of a later update, which is a new version, sets it again.
    if (needRefresh && !newVersionWaits(registered)) {
      setNeedRefresh(false);

      return;
    }
    if (needRefresh) {
      log("info", "A new version is available. Reload from the status bar to use it.");
      const update: WaitingUpdate = {
        dismiss: () => {
          setNeedRefresh(false);
        },
        reload: () => {
          setState({ phase: "applying", update });
          void updateServiceWorker(true);
          setTimeout(() => {
            // The page reloads once the browser activates the version; a notice still applying then has not been served.
            if (state?.update === update && state.phase === "applying") {
              setState({ phase: "stalled", update });
            }
          }, ACTIVATION_WAIT_MS);
        },
      };
      setState({ phase: "waiting", update });
    } else {
      setState(undefined);
    }
  }, [needRefresh, registered, setNeedRefresh, updateServiceWorker]);
}

/** What the notice says in each phase. */
const NOTICE: Readonly<Record<UpdatePhase, string>> = {
  applying: "Updating.",
  stalled: "The update has not started yet. Reloading the page offers it again.",
  waiting: "A new version is available.",
};

function reloadPage(): void {
  globalThis.location.reload();
}

/**
 * The status bar's notice of a waiting new version, with its choices.
 * @returns The notice, or nothing while no version waits.
 */
export function UpdateStatus(): ReactElement | undefined {
  const current = useSyncExternalStore(subscribe, () => state);
  if (current === undefined) {
    return undefined;
  }
  const { phase, update } = current;
  const applying = phase === "applying";

  return (
    <Group data-testid="update-prompt" data-update={phase} gap={4} role="status" wrap="nowrap">
      <span>{NOTICE[phase]}</span>
      <Button
        disabled={applying}
        onClick={phase === "stalled" ? reloadPage : update.reload}
        size="compact-sm"
        variant="filled"
      >
        Reload
      </Button>
      <Button
        color="gray"
        disabled={applying}
        onClick={update.dismiss}
        size="compact-sm"
        variant="subtle"
      >
        Dismiss
      </Button>
    </Group>
  );
}
