import { Button, Group } from "@mantine/core";
import { useEffect, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { announce, log } from "../workbench/output-log.ts";

/** A waiting new version: how to take it up and how to put it off. */
interface WaitingUpdate {
  readonly reload: () => void;
  readonly dismiss: () => void;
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

/**
 * Registers the service worker and tells the user when the app can work offline, in a toast, and when a new version is waiting, in the status bar where it covers nothing. The new version never takes over by itself, so an update cannot interrupt a running simulation.
 */
export function useUpdateNotice(): void {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();

  useEffect(() => {
    if (offlineReady) {
      announce("success", "Ready to work offline.");
      setOfflineReady(false);
    }
  }, [offlineReady, setOfflineReady]);

  useEffect(() => {
    if (!needRefresh) {
      setWaiting(undefined);

      return;
    }
    log("info", "A new version is available. Reload from the status bar to use it.");
    setWaiting({
      dismiss: () => {
        setNeedRefresh(false);
      },
      reload: () => {
        void updateServiceWorker(true);
      },
    });
  }, [needRefresh, setNeedRefresh, updateServiceWorker]);
}

/**
 * The status bar's notice of a waiting new version, with its two choices.
 * @returns The notice, or nothing while no version waits.
 */
export function UpdateStatus(): ReactElement | undefined {
  const update = useSyncExternalStore(subscribe, () => waiting);
  if (update === undefined) {
    return undefined;
  }

  return (
    <Group gap={4} role="status" wrap="nowrap">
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
