import { Alert, Button, Code, Stack, Text } from "@mantine/core";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import type { ReactElement } from "react";
import { listed } from "../experiment.ts";
import type { CommandLine } from "../experiment.ts";
import { CommandText } from "./command-text.tsx";
import { command as commandStyle } from "./experiments.css.ts";

const ALERT_ICON = 16;
const BUTTON_ICON = 14;

/** The properties of {@link CommandPanel}. */
interface CommandPanelProps {
  readonly command: CommandLine;
  /** Copies the command. */
  readonly onCopy: () => void;
}

/**
 * The experiment as a command. One that cannot say all of the experiment's settings runs another search, so what it leaves out is said before the command and on the button that copies it.
 * @param props - The command and what copies it.
 * @returns The panel.
 */
export function CommandPanel(props: CommandPanelProps): ReactElement {
  const { onCopy } = props;
  const { command, unsupported } = props.command;

  return (
    <Stack gap="xs">
      {unsupported.length === 0 ? (
        <Text c="dimmed" size="sm">
          This command runs the same search and writes the same log.
        </Text>
      ) : (
        <Alert
          color="yellow"
          icon={<IconAlertTriangle aria-hidden size={ALERT_ICON} />}
          role="note"
          title="This command runs a different search"
          variant="light"
        >
          <Text size="sm">
            The command line has no flag for {listed(unsupported)}, so this page alone runs the
            search as it is set here.
          </Text>
        </Alert>
      )}
      <Code block className={commandStyle}>
        <CommandText command={command} />
      </Code>
      <Button
        leftSection={<IconCopy aria-hidden size={BUTTON_ICON} />}
        onClick={onCopy}
        size="compact-sm"
        style={{ alignSelf: "flex-end" }}
        variant="default"
      >
        {unsupported.length === 0
          ? "Copy command"
          : `Copy command without ${unsupported.length === 1 ? "that setting" : "those settings"}`}
      </Button>
    </Stack>
  );
}
