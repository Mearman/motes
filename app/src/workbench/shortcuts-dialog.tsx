import { Modal, Stack, Table, Text, Title } from "@mantine/core";
import type { ReactElement } from "react";
import type { Command } from "./commands.tsx";
import { BLOCK_EDITOR_KEYS, HOTKEYS, NAVIGATION_KEYS, VIEWER_KEYS } from "./commands.tsx";
import { ShortcutKeys } from "./shortcut-keys.tsx";

/** The properties of the shortcuts dialog. */
interface ShortcutsDialogProps {
  readonly opened: boolean;
  readonly onClose: () => void;
  /** The commands; those with a hotkey are listed. */
  readonly commands: readonly Command[];
}

interface ShortcutRow {
  readonly hotkey: string;
  readonly label: string;
}

function ShortcutSection(props: {
  readonly title: string;
  readonly rows: readonly ShortcutRow[];
}): ReactElement {
  return (
    <Stack gap={4}>
      <Title c="dimmed" order={3} size="xs" tt="uppercase">
        {props.title}
      </Title>
      <Table highlightOnHover verticalSpacing={5}>
        <Table.Tbody>
          {props.rows.map((row) => (
            <Table.Tr key={row.label}>
              <Table.Td>{row.label}</Table.Td>
              <Table.Td align="right">
                <ShortcutKeys hotkey={row.hotkey} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}

/**
 * The keyboard shortcuts: grouped into Workbench, Simulation, Block editor and Navigation sections.
 * @param props - Whether it is open, how to close it, and the commands.
 * @returns The dialog.
 */
export function ShortcutsDialog(props: ShortcutsDialogProps): ReactElement {
  const workbenchRows: ShortcutRow[] = [
    { hotkey: HOTKEYS.palette, label: "Open the command palette" },
    ...props.commands.flatMap((command) =>
      command.hotkey === undefined ? [] : [{ hotkey: command.hotkey, label: command.label }],
    ),
  ];
  const simulationRows: ShortcutRow[] = VIEWER_KEYS.map((key) => ({
    hotkey: key.keys,
    label: key.label,
  }));
  const blockEditorRows: ShortcutRow[] = BLOCK_EDITOR_KEYS.map((key) => ({
    hotkey: key.keys,
    label: key.label,
  }));
  const navigationRows: ShortcutRow[] = NAVIGATION_KEYS.map((key) => ({
    hotkey: key.keys,
    label: key.label,
  }));

  return (
    <Modal onClose={props.onClose} opened={props.opened} size="lg" title="Keyboard shortcuts">
      <Stack gap="md">
        <ShortcutSection rows={workbenchRows} title="Workbench" />
        <ShortcutSection rows={simulationRows} title="Simulation (on a model page)" />
        <ShortcutSection
          rows={blockEditorRows}
          title="Block editor (while the blocks have focus)"
        />
        <ShortcutSection rows={navigationRows} title="Navigation" />
        <Text c="dimmed" size="xs">
          The command palette lists every model and every other command of the workbench.
        </Text>
      </Stack>
    </Modal>
  );
}
