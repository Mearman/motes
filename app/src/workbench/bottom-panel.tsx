import { ActionIcon, Group, ScrollArea, Tabs, Text, Tooltip } from "@mantine/core";
import { IconClearAll, IconX } from "@tabler/icons-react";
import type { ReactElement } from "react";
import { BOTTOM_TABS, useLayout } from "./layout.tsx";
import type { BottomTab } from "./layout.tsx";
import { clearLog, useOutputLog } from "./output-log.ts";
import type { OutputLevel } from "./output-log.ts";
import { Slot } from "./slots.tsx";
import { useWorkbenchStatus } from "./status-store.ts";
import { outputList, panelTabs, tabPanel } from "./workbench.css.ts";

const ICON = 16;

/** The colour of an entry's level, from the theme. */
const LEVEL_COLOURS: Readonly<Record<OutputLevel, string>> = {
  info: "dimmed",
  problem: "red",
  success: "moss",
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

  return entries.length === 0 ? (
    <Text c="dimmed" p="sm" size="xs">
      Nothing yet. Links copied, updates and problems are listed here.
    </Text>
  ) : (
    <ol aria-live="polite" className={outputList}>
      {entries.map((entry) => (
        <li key={entry.id}>
          <Text c="dimmed" component="time" dateTime={entry.at.toISOString()} inherit span>
            {entry.at.toLocaleTimeString("en-GB")}
          </Text>{" "}
          <Text c={LEVEL_COLOURS[entry.level]} component="span" inherit>
            {entry.message}
          </Text>
        </li>
      ))}
    </ol>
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
  const offered = BOTTOM_TABS.filter((tab) => {
    if (tab === "events") {
      return true;
    }

    return (
      model !== undefined && !props.narrow && (tab !== "source" || layout.sourceDock === "bottom")
    );
  });
  const shown = offered.includes(layout.bottomTab) ? layout.bottomTab : "events";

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
      <Group gap={0} justify="space-between" wrap="nowrap">
        <Tabs.List>
          {offered.map((tab) => (
            <Tabs.Tab key={tab} size="xs" value={tab}>
              {TAB_LABELS[tab]}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Group gap={2} pr="xs" wrap="nowrap">
          {shown === "events" ? (
            <Tooltip label="Clear the events">
              <ActionIcon aria-label="Clear the events" color="gray" onClick={clearLog} size="sm">
                <IconClearAll aria-hidden size={ICON} />
              </ActionIcon>
            </Tooltip>
          ) : undefined}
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
        </Group>
      </Group>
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
