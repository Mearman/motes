import { ActionIcon, Group, ScrollArea, Text, Tooltip } from "@mantine/core";
import { IconClearAll, IconX } from "@tabler/icons-react";
import type { ReactElement } from "react";
import { useLayout } from "./layout.tsx";
import { clearLog, useOutputLog } from "./output-log.ts";
import type { OutputLevel } from "./output-log.ts";
import { outputList, sideTitle } from "./workbench.css.ts";

const ICON = 16;

/** The colour of an entry's level, from the theme. */
const LEVEL_COLOURS: Readonly<Record<OutputLevel, string>> = {
  info: "dimmed",
  problem: "red",
  success: "moss",
};

/** The properties of {@link OutputPanel}. */
interface OutputPanelProps {
  readonly id: string;
}

/**
 * The output panel: what the workbench did and what went wrong, newest last, with the time of each.
 * @param props - The pane's id, which its separator controls.
 * @returns The panel's content.
 */
export function OutputPanel(props: OutputPanelProps): ReactElement {
  const entries = useOutputLog();
  const layout = useLayout();

  return (
    <section aria-label="Output" id={props.id}>
      <div className={sideTitle}>
        <span>Output</span>
        <Group gap={2}>
          <Tooltip label="Clear the output">
            <ActionIcon aria-label="Clear the output" color="gray" onClick={clearLog} size="sm">
              <IconClearAll aria-hidden size={ICON} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Hide the output panel">
            <ActionIcon
              aria-label="Hide the output panel"
              color="gray"
              onClick={layout.toggleBottom}
              size="sm"
            >
              <IconX aria-hidden size={ICON} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>
      <ScrollArea.Autosize mah="100%" type="auto">
        {entries.length === 0 ? (
          <Text c="dimmed" px="sm" size="xs">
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
        )}
      </ScrollArea.Autosize>
    </section>
  );
}
