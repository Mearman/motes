import {
  ActionIcon,
  Tooltip,
  UnstyledButton,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import { spotlight } from "@mantine/spotlight";
import { IconLink, IconMoon, IconSun, IconTerminal2 } from "@tabler/icons-react";
import type { ReactElement } from "react";
import { UpdateStatus } from "../components/update-prompt.tsx";
import { OfflineStatus } from "../offline/offline-status.tsx";
import { copyLink, HOTKEYS } from "./commands.tsx";
import { useLayout } from "./layout.tsx";
import { hotkeyParts } from "./shortcut-keys.tsx";
import { useWorkbenchStatus } from "./status-store.ts";
import type { RunState } from "./status-store.ts";
import { keep, runDot, statusBar, statusItem, statusSpacer, wideOnly } from "./workbench.css.ts";

const ICON = 14;

/** The run state in a word. */
function describeRun(run: RunState | undefined): string {
  if (run === undefined) {
    return "No simulation";
  }
  if (run.error !== undefined) {
    return "Stopped by an error";
  }

  return run.playing ? "Playing" : "Paused";
}

/**
 * The status bar: what runs and where it is, then the bottom panel, the colour scheme, the link and the palette.
 * @returns The bar.
 */
export function StatusBar(): ReactElement {
  const { model, run } = useWorkbenchStatus();
  const layout = useLayout();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme("dark");
  const other = scheme === "dark" ? "light" : "dark";
  const runText = describeRun(run);

  return (
    <div className={statusBar}>
      <span className={`${statusItem} ${keep}`}>
        <span
          aria-hidden
          className={runDot}
          data-playing={run?.playing === true ? "" : undefined}
        />
        <span>{runText}</span>
      </span>
      {model === undefined ? undefined : (
        <span className={`${statusItem} ${wideOnly}`}>{model.title}</span>
      )}
      {run?.tick === undefined ? undefined : (
        <span className={`${statusItem} ${wideOnly}`}>Tick {run.tick.toLocaleString("en-GB")}</span>
      )}
      {run?.seed === undefined ? undefined : (
        <span className={`${statusItem} ${wideOnly}`}>Seed {run.seed}</span>
      )}
      {model === undefined ? undefined : (
        <span className={`${statusItem} ${wideOnly}`}>Engine v{model.engine}</span>
      )}
      <span className={statusSpacer} />
      <OfflineStatus />
      <UpdateStatus />
      <Tooltip label={layout.bottomOpen ? "Hide the bottom panel" : "Show the bottom panel"}>
        <ActionIcon
          aria-label={layout.bottomOpen ? "Hide the bottom panel" : "Show the bottom panel"}
          aria-pressed={layout.bottomOpen}
          color="gray"
          onClick={layout.toggleBottom}
          size="md"
        >
          <IconTerminal2 aria-hidden size={ICON} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={`Use the ${other} colour scheme`}>
        <ActionIcon
          aria-label={`Use the ${other} colour scheme`}
          color="gray"
          onClick={() => {
            setColorScheme(other);
          }}
          size="md"
        >
          {scheme === "dark" ? (
            <IconSun aria-hidden size={ICON} />
          ) : (
            <IconMoon aria-hidden size={ICON} />
          )}
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Copy a link to this page">
        <ActionIcon
          aria-label="Copy a link to this page"
          color="gray"
          onClick={() => {
            void copyLink();
          }}
          size="md"
        >
          <IconLink aria-hidden size={ICON} />
        </ActionIcon>
      </Tooltip>
      <UnstyledButton className={`${statusItem} ${keep} ${wideOnly}`} onClick={spotlight.open}>
        {hotkeyParts(HOTKEYS.palette).join(" ")} for commands
      </UnstyledButton>
    </div>
  );
}
