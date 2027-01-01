import { ActionIcon, Button, Progress, Tooltip, VisuallyHidden } from "@mantine/core";
import IconCloud from "@tabler/icons-react/icons/IconCloud";
import IconCloudCheck from "@tabler/icons-react/icons/IconCloudCheck";
import IconCloudDownload from "@tabler/icons-react/icons/IconCloudDownload";
import IconCloudOff from "@tabler/icons-react/icons/IconCloudOff";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import IconRefresh from "@tabler/icons-react/icons/IconRefresh";
import { useEffect } from "react";
import type { ReactElement } from "react";
import { log } from "../workbench/output-log.ts";
import {
  phoneOnly,
  sheddingItem,
  sheddingLabel,
  sheddingPart,
  widerThanPhone,
} from "../workbench/workbench.css.ts";
import { STATUS_ICON_PX } from "../workbench/sizes.ts";
import type { OfflineState } from "./offline-cache.ts";
import { percentDone } from "../percent-done.ts";
import { startOffline, useOfflineState } from "./offline-store.ts";

const BYTES_PER_MEGABYTE = 1_000_000;
/** The width of the progress bar in the status bar, in pixels. */
const PROGRESS_WIDTH = 56;
/** The words of the states that carry nothing to show. */
const FIXED_TEXT = {
  deferred: "Ready to work offline except Python, which is not saved while data saver is on.",
  installing: "Preparing to work offline.",
  unsupported: "Offline use needs the installed app in a browser with service workers.",
} as const;

/**
 * A size in megabytes, for the status line.
 * @param bytes - The size.
 * @returns The size with its unit.
 */
function megabytes(bytes: number): string {
  return `${(bytes / BYTES_PER_MEGABYTE).toLocaleString("en-GB", { maximumFractionDigits: 1 })} MB`;
}

/**
 * The words of the status line for a state.
 * @param state - How far the app is from working offline.
 * @returns The status text.
 */
export function offlineText(state: OfflineState): string {
  if (state.kind === "caching") {
    return `Saving for offline use: ${String(percentDone(state.done, state.total))}%.`;
  }
  if (state.kind === "ready") {
    return state.stored === undefined
      ? "Ready to work offline."
      : `Ready to work offline. ${megabytes(state.stored)} stored.`;
  }
  if (state.kind === "retrying") {
    return `Not ready to work offline: ${state.message}. Trying again (attempt ${String(state.attempt + 1)} of ${String(state.attempts)}).`;
  }
  if (state.kind === "failed") {
    return `Not ready to work offline: ${state.message}`;
  }

  return FIXED_TEXT[state.kind];
}

/** What the button of a state that offers an action says it does. */
const ACTION_LABELS = {
  deferred: "Save Python for offline use",
  failed: "Try again",
} as const;

const COMPACT_LABELS: Readonly<
  Record<Exclude<OfflineState["kind"], "caching" | "retrying">, string>
> = {
  deferred: "Offline (no Python)",
  failed: "Offline failed",
  installing: "Preparing offline",
  ready: "Offline ready",
  unsupported: "Online only",
};

function compactOfflineLabel(state: OfflineState): string {
  if (state.kind === "caching") {
    return `Saving ${String(percentDone(state.done, state.total))}%`;
  }
  if (state.kind === "retrying") {
    return `Retrying ${String(state.attempt + 1)}/${String(state.attempts)}`;
  }

  return COMPACT_LABELS[state.kind];
}

/** The words of each state on a phone's status bar, short enough to show whole beside the bar's buttons; a state with a button of its own shows the button instead, whose words say what it does. */
const PHONE_LABELS: Readonly<
  Record<Exclude<OfflineState["kind"], "caching" | "retrying">, string | undefined>
> = {
  deferred: undefined,
  failed: undefined,
  installing: "Preparing",
  ready: "Offline ready",
  unsupported: "Online only",
};

function phoneOfflineLabel(state: OfflineState): string | undefined {
  if (state.kind === "caching" || state.kind === "retrying") {
    return compactOfflineLabel(state);
  }

  return PHONE_LABELS[state.kind];
}

function OfflineIcon(props: { readonly kind: OfflineState["kind"] }): ReactElement {
  switch (props.kind) {
    case "ready":
      return <IconCloudCheck aria-hidden size={STATUS_ICON_PX} />;
    case "caching":
    case "installing":
    case "retrying":
      return <IconCloudDownload aria-hidden size={STATUS_ICON_PX} />;
    case "failed":
    case "unsupported":
      return <IconCloudOff aria-hidden size={STATUS_ICON_PX} />;
    case "deferred":
      return <IconCloud aria-hidden size={STATUS_ICON_PX} />;
  }
}

/**
 * The status bar's word on whether the app works offline: preparing, saving the Python runtime with its progress, ready with the space the app stores, or what stopped it, with a way to go on. Where the bar has no room for the words the icon stands alone, and the tooltip and the text for assistive technology say them. Starts the background caching when it first shows, and notes in the output log when the app is ready.
 * @returns The status.
 */
export function OfflineStatus(): ReactElement {
  const state = useOfflineState();
  useEffect(() => {
    startOffline(false);
  }, []);
  useEffect(() => {
    if (state.kind === "ready") {
      log("success", "Ready to work offline.");
    }
  }, [state.kind]);

  const fullText = offlineText(state);
  const retry = (): void => {
    startOffline(true);
  };

  return (
    <div
      className={sheddingItem}
      data-build={__MOTES_BUILD_ID__}
      data-offline={state.kind}
      data-testid="offline-status"
      role="status"
    >
      <Tooltip label={fullText}>
        <span className={sheddingLabel}>
          <span className={sheddingPart}>
            <OfflineIcon kind={state.kind} />
          </span>
          <span aria-hidden className={sheddingPart}>
            <span className={widerThanPhone}>{compactOfflineLabel(state)}</span>
            <span className={phoneOnly}>{phoneOfflineLabel(state)}</span>
          </span>
          <VisuallyHidden>{fullText}</VisuallyHidden>
        </span>
      </Tooltip>
      {state.kind === "caching" ? (
        <Progress.Root w={PROGRESS_WIDTH}>
          <Progress.Section
            aria-label="Saved for offline use"
            value={percentDone(state.done, state.total)}
          />
        </Progress.Root>
      ) : undefined}
      {state.kind === "deferred" || state.kind === "failed" ? (
        <>
          <span className={widerThanPhone}>
            <Button color="gray" onClick={retry} size="compact-sm" variant="subtle">
              {ACTION_LABELS[state.kind]}
            </Button>
          </span>
          {/* A phone's bar has room for the action's icon, not its words, which its name, its tooltip and the full status carry. */}
          <span className={phoneOnly}>
            <Tooltip label={ACTION_LABELS[state.kind]}>
              <ActionIcon aria-label={ACTION_LABELS[state.kind]} color="gray" onClick={retry}>
                {state.kind === "deferred" ? (
                  <IconDownload aria-hidden size={STATUS_ICON_PX} />
                ) : (
                  <IconRefresh aria-hidden size={STATUS_ICON_PX} />
                )}
              </ActionIcon>
            </Tooltip>
          </span>
        </>
      ) : undefined}
    </div>
  );
}
