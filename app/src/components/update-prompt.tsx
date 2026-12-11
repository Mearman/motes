import type { ReactElement } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

/**
 * Registers the service worker and tells the user when the app can work offline and when a new version is waiting. The new version never takes over by itself, so an update cannot interrupt a running simulation.
 * @returns A status line, or nothing.
 */
export function UpdatePrompt(): ReactElement | undefined {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh && !offlineReady) {
    return undefined;
  }

  return (
    <div className="update" role="status">
      <span>{needRefresh ? "A new version is available." : "Ready to work offline."}</span>
      {needRefresh ? (
        <button
          onClick={() => {
            void updateServiceWorker(true);
          }}
          type="button"
        >
          Reload
        </button>
      ) : undefined}
      <button
        onClick={() => {
          setNeedRefresh(false);
          setOfflineReady(false);
        }}
        type="button"
      >
        Dismiss
      </button>
    </div>
  );
}
