import { ActionIcon, Box, ScrollArea, Text, Tooltip } from "@mantine/core";
import IconClearAll from "@tabler/icons-react/icons/IconClearAll";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { DockTabs } from "./dock-tabs.tsx";
import { EVENTS_TAB } from "./dock-layout.ts";
import { useLayout } from "./layout.tsx";
import { announce, clearLog, useOutputLog } from "./output-log.ts";
import type { OutputLevel } from "./output-log.ts";
import { outputDot, outputEntry, outputList, outputProblem } from "./workbench.css.ts";

const ICON = 16;

/** The colour of an entry's level, from the theme; a problem is drawn in the theme's danger colour, which meets the contrast of text on the panel in both schemes. */
const LEVEL_COLOURS: Readonly<Record<Exclude<OutputLevel, "problem">, string>> = {
  info: "dimmed",
  success: "moss",
};

const DOT_COLOURS: Readonly<Record<OutputLevel, string>> = {
  info: "gray.5",
  problem: "red.6",
  success: "moss.6",
};

/**
 * The workbench's events: what it did and what went wrong, newest last, with the time of each.
 * @returns The list, or a note while it is empty.
 */
function Events(): ReactElement {
  const entries = useOutputLog();
  const tail = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tail.current?.scrollIntoView({ block: "end" });
  }, [entries.length]);

  return entries.length === 0 ? (
    <Text c="dimmed" p="sm" size="xs">
      Nothing yet. Links copied, updates and problems are listed here.
    </Text>
  ) : (
    <>
      <ol aria-live="polite" className={outputList}>
        {entries.map((entry) => (
          <li className={outputEntry} key={entry.id}>
            <Box bg={DOT_COLOURS[entry.level]} className={outputDot} />
            <Text c="dimmed" component="time" dateTime={entry.at.toISOString()} inherit span>
              {entry.at.toLocaleTimeString("en-GB")}
            </Text>
            {entry.level === "problem" ? (
              <span className={outputProblem}>{entry.message}</span>
            ) : (
              <Text c={LEVEL_COLOURS[entry.level]} component="span" inherit>
                {entry.message}
              </Text>
            )}
          </li>
        ))}
      </ol>
      <div ref={tail} />
    </>
  );
}

/** The properties of {@link BottomPanel}. */
interface BottomPanelProps {
  /** The panel's id, which its separator controls. */
  readonly id: string;
  /** Whether the screen is narrow, where the model's panels are tabs of its page and the panel holds only the events. */
  readonly narrow: boolean;
}

/**
 * The bottom dock, in the manner of an editor's panel: tabs for the panels docked here and the workbench's events. The panels are slots their page fills, so they show what the running model shows; each tab scrolls on its own. Events are the whole panel on a narrow screen.
 * @param props - The panel's id and whether the screen is narrow.
 * @returns The panel.
 */
export function BottomPanel(props: BottomPanelProps): ReactElement {
  const layout = useLayout();
  const entries = useOutputLog();

  const copyEvents = async (): Promise<void> => {
    if (entries.length === 0) {
      return;
    }
    const text = entries
      .map((entry) => `${entry.at.toLocaleTimeString("en-GB")} [${entry.level}] ${entry.message}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      announce("success", "Events copied to the clipboard.");
    } catch (error) {
      announce(
        "problem",
        `Events could not be copied: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  return (
    <DockTabs
      actions={(tab) =>
        tab === EVENTS_TAB ? (
          <>
            {entries.length > 0 ? (
              <Tooltip label="Copy events">
                <ActionIcon
                  aria-label="Copy events"
                  color="gray"
                  onClick={() => {
                    void copyEvents();
                  }}
                  size="sm"
                >
                  <IconCopy aria-hidden size={ICON} />
                </ActionIcon>
              </Tooltip>
            ) : undefined}
            <Tooltip label="Clear the events">
              <ActionIcon aria-label="Clear the events" color="gray" onClick={clearLog} size="sm">
                <IconClearAll aria-hidden size={ICON} />
              </ActionIcon>
            </Tooltip>
          </>
        ) : undefined
      }
      dock="bottom"
      events={
        <ScrollArea
          h="100%"
          type="auto"
          viewportProps={{ "aria-label": "Event log", role: "region", tabIndex: 0 }}
        >
          <Events />
        </ScrollArea>
      }
      hideLabel="Hide the bottom panel"
      id={props.id}
      label="Bottom panel"
      narrow={props.narrow}
      {...(props.narrow ? {} : { onHide: layout.toggleBottom })}
    />
  );
}
