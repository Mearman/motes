import { Button, Group } from "@mantine/core";
import { useEffect, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { log } from "../workbench/output-log.ts";

/** What the service worker has to say: the app works offline, or a new version waits and can be taken up. */
type WaitingUpdate =
  | { readonly kind: "offline"; readonly dismiss: () => void }
  | { readonly kind: "update"; readonly dismiss: () => void; readonly reload: () => void };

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
 * Registers the service worker and tells the user, in the status bar where it covers nothing, when the app can work offline and when a new version is waiting. The new version never takes over by itself, so an update cannot interrupt a running simulation.
 */
export function useUpdateNotice(): void {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();

  useEffect(() => {
    if (needRefresh) {
      log("info", "A new version is available. Reload from the status bar to use it.");
      setWaiting({
        dismiss: () => {
          setNeedRefresh(false);
        },
        kind: "update",
        reload: () => {
          void updateServiceWorker(true);
        },
      });
    } else if (offlineReady) {
      log("success", "Ready to work offline.");
      setWaiting({
        dismiss: () => {
          setOfflineReady(false);
        },
        kind: "offline",
      });
    } else {
      setWaiting(undefined);
    }
  }, [needRefresh, offlineReady, setNeedRefresh, setOfflineReady, updateServiceWorker]);
}

/**
 * The status bar's notice from the service worker, with its choices.
 * @returns The notice, or nothing while there is none.
 */
export function UpdateStatus(): ReactElement | undefined {
  const update = useSyncExternalStore(subscribe, () => waiting);
  if (update === undefined) {
    return undefined;
  }

  return (
    <Group gap={4} role="status" wrap="nowrap">
      <span>
        {update.kind === "update" ? "A new version is available." : "Ready to work offline."}
      </span>
      {update.kind === "update" ? (
        <Button onClick={update.reload} size="compact-xs" variant="filled">
          Reload
        </Button>
      ) : undefined}
      <Button color="gray" onClick={update.dismiss} size="compact-xs" variant="subtle">
        Dismiss
      </Button>
    </Group>
  );
}
