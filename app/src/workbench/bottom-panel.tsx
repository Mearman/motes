import { ActionIcon, Box, Group, ScrollArea, Tabs, Text, Tooltip } from "@mantine/core";
import IconClearAll from "@tabler/icons-react/icons/IconClearAll";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconX from "@tabler/icons-react/icons/IconX";
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { BOTTOM_TABS, useLayout } from "./layout.tsx";
import type { BottomTab } from "./layout.tsx";
import { announce, clearLog, useOutputLog } from "./output-log.ts";
import type { OutputLevel } from "./output-log.ts";
import { Slot } from "./slots.tsx";
import { useWorkbenchStatus } from "./status-store.ts";
import {
  bottomHeader,
  bottomTabList,
  outputDot,
  outputEntry,
  outputList,
  panelTabs,
  tabPanel,
} from "./workbench.css.ts";

const ICON = 16;

/** The colour of an entry's level, from the theme. */
const LEVEL_COLOURS: Readonly<Record<OutputLevel, string>> = {
  info: "dimmed",
  problem: "red",
  success: "moss",
};

const DOT_COLOURS: Readonly<Record<OutputLevel, string>> = {
  info: "gray.5",
  problem: "red.6",
  success: "moss.6",
};

/** The label of each tab. */
const TAB_LABELS: Readonly<Record<BottomTab, string>> = {
  events: "Events",
  plots: "Plots",
  source: "Source",
  table: "Run table",
};

function isBottomTab(value: string | null): value is BottomTab {
  return BOTTOM_TABS.some((tab) => tab === value);
}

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
            <Text c={LEVEL_COLOURS[entry.level]} component="span" inherit>
              {entry.message}
            </Text>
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
  /** Whether the screen is narrow, where the model's plots and run table are tabs of its page and the panel holds only the events. */
  readonly narrow: boolean;
}

/**
 * The bottom panel, in the manner of an editor's: tabs for the open model's plots and run table, the workbench's events, and the source when it is docked here. The model's tabs are slots its page fills, so they show what the running model shows; each tab scrolls on its own.
 * @param props - The panel's id and whether the screen is narrow.
 * @returns The panel.
 */
export function BottomPanel(props: BottomPanelProps): ReactElement {
  const layout = useLayout();
  const { model } = useWorkbenchStatus();
  const entries = useOutputLog();
  const offered = BOTTOM_TABS.filter((tab) => {
    if (tab === "events") {
      return true;
    }

    return (
      model !== undefined && !props.narrow && (tab !== "source" || layout.sourceDock === "bottom")
    );
  });
  const shown = offered.includes(layout.bottomTab) ? layout.bottomTab : "events";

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
    <Tabs
      aria-label="Bottom panel"
      className={panelTabs}
      component="section"
      id={props.id}
      keepMounted
      onChange={(value) => {
        if (isBottomTab(value)) {
          layout.showBottomTab(value);
        }
      }}
      value={shown}
      variant="default"
    >
      <div className={bottomHeader}>
        <Tabs.List className={bottomTabList}>
          {offered.map((tab) => (
            <Tabs.Tab key={tab} size="xs" value={tab}>
              {TAB_LABELS[tab]}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Group gap={2} pr="xs" wrap="nowrap">
          {shown === "events" ? (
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
          ) : undefined}
          {props.narrow ? undefined : (
            <Tooltip label="Hide the bottom panel">
              <ActionIcon
                aria-label="Hide the bottom panel"
                color="gray"
                onClick={layout.toggleBottom}
                size="sm"
              >
                <IconX aria-hidden size={ICON} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </div>
      {offered.map((tab) => (
        <Tabs.Panel className={tabPanel} key={tab} value={tab}>
          {tab === "events" ? (
            <ScrollArea h="100%" type="auto">
              <Events />
            </ScrollArea>
          ) : (
            <Slot name={tab === "source" ? "source-bottom" : tab} />
          )}
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}
