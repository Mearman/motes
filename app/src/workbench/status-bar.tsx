import {
  ActionIcon,
  Tooltip,
  UnstyledButton,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import { spotlight } from "@mantine/spotlight";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconMoon from "@tabler/icons-react/icons/IconMoon";
import IconSun from "@tabler/icons-react/icons/IconSun";
import IconTerminal2 from "@tabler/icons-react/icons/IconTerminal2";
import type { ReactElement } from "react";
import { UpdateStatus } from "../components/update-prompt.tsx";
import { OfflineStatus } from "../offline/offline-status.tsx";
import { copyLink, HOTKEYS } from "./commands.tsx";
import { useLayout } from "./layout.tsx";
import { useOutputLog } from "./output-log.ts";
import { hotkeyParts } from "./shortcut-keys.tsx";
import { STATUS_ICON_PX } from "./sizes.ts";
import { didNotStart, useWorkbenchStatus } from "./status-store.ts";
import type { RunState } from "./status-store.ts";
import {
  keep,
  leftoverWidth,
  problemBadge,
  problemDot,
  runDot,
  sheddingLabel,
  sheddingPart,
  statusBar,
  statusButton,
  statusDivider,
  statusItem,
  touchTarget,
  wideOnly,
} from "./workbench.css.ts";

/** The run state in a word. */
function describeRun(run: RunState | undefined): string {
  if (run === undefined) {
    return "No simulation";
  }
  if (run.error !== undefined) {
    return didNotStart(run) ? "Did not start" : "Stopped by an error";
  }
  // A run has a tick once its first frame is drawn: until then its model is being built, and there is nothing to have paused.
  if (run.tick === undefined) {
    return run.reached === undefined ? "Building" : "Running to tick";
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
  const events = useOutputLog();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme("dark");
  const other = scheme === "dark" ? "light" : "dark";
  const runText = describeRun(run);
  // Before the first frame the only tick there is is the one a move to a later tick has reached.
  const tick = run?.tick ?? run?.reached;
  // What the bar says of the model, from what a reader needs most to what they need least: the last goes first where the bar runs short.
  const facts = [
    { name: "model", text: model?.title },
    {
      name: "tick",
      // The tick of an earlier version of a model that did not start is no tick of this one.
      text:
        run === undefined || tick === undefined || didNotStart(run)
          ? undefined
          : `Tick ${tick.toLocaleString("en-GB")}`,
    },
    { name: "seed", text: run?.seed === undefined ? undefined : `Seed ${String(run.seed)}` },
    { name: "engine", text: model === undefined ? undefined : `Engine v${String(model.engine)}` },
  ];
  const hasProblem = events.some((entry) => entry.level === "problem");

  return (
    <div className={statusBar}>
      <span className={`${statusItem} ${keep}`}>
        <span
          aria-hidden
          className={runDot}
          data-error={run?.error === undefined ? undefined : ""}
          data-playing={run?.playing === true ? "" : undefined}
        />
        <span>{runText}</span>
      </span>
      <span className={`${sheddingLabel} ${leftoverWidth}`}>
        {/* The items wrap after this, so the first of them goes too when it does not fit. */}
        <span aria-hidden className={sheddingPart} />
        {facts.map(({ name, text }) =>
          text === undefined ? undefined : (
            <span className={`${sheddingPart} ${wideOnly}`} key={name}>
              <span aria-hidden className={statusDivider} />
              <span className={statusItem}>{text}</span>
            </span>
          ),
        )}
      </span>
      <OfflineStatus />
      <UpdateStatus />
      <span aria-hidden className={statusDivider} />
      <Tooltip label={layout.bottomOpen ? "Hide the bottom panel" : "Show the bottom panel"}>
        <ActionIcon
          aria-label={layout.bottomOpen ? "Hide the bottom panel" : "Show the bottom panel"}
          aria-pressed={layout.bottomOpen}
          className={`${problemBadge} ${touchTarget}`}
          color={layout.bottomOpen ? "moss" : "gray"}
          onClick={layout.toggleBottom}
          size="sm"
          variant={layout.bottomOpen ? "light" : "subtle"}
        >
          <IconTerminal2 aria-hidden size={STATUS_ICON_PX} />
          {hasProblem ? <span aria-hidden className={problemDot} /> : undefined}
        </ActionIcon>
      </Tooltip>
      <Tooltip label={`Use the ${other} colour scheme`}>
        <ActionIcon
          aria-label={`Use the ${other} colour scheme`}
          className={touchTarget}
          color="gray"
          onClick={() => {
            setColorScheme(other);
          }}
          size="sm"
        >
          {scheme === "dark" ? (
            <IconSun aria-hidden size={STATUS_ICON_PX} />
          ) : (
            <IconMoon aria-hidden size={STATUS_ICON_PX} />
          )}
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Copy a link to this page">
        <ActionIcon
          aria-label="Copy a link to this page"
          className={touchTarget}
          color="gray"
          onClick={() => {
            void copyLink();
          }}
          size="sm"
        >
          <IconLink aria-hidden size={STATUS_ICON_PX} />
        </ActionIcon>
      </Tooltip>
      <UnstyledButton className={`${statusButton} ${keep} ${wideOnly}`} onClick={spotlight.open}>
        {hotkeyParts(HOTKEYS.palette).join(" ")} for commands
      </UnstyledButton>
    </div>
  );
}
