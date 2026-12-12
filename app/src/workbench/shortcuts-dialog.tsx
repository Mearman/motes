import { Modal, Table, Text } from "@mantine/core";
import type { ReactElement } from "react";
import type { Command } from "./commands.tsx";
import { HOTKEYS, NAVIGATION_KEYS, VIEWER_KEYS } from "./commands.tsx";
import { ShortcutKeys } from "./shortcut-keys.tsx";

/** The properties of the shortcuts dialog. */
interface ShortcutsDialogProps {
  readonly opened: boolean;
  readonly onClose: () => void;
  /** The commands; those with a hotkey are listed. */
  readonly commands: readonly Command[];
}

/**
 * The keyboard shortcuts: the command palette, every command with a hotkey, and the keys the running model answers to.
 * @param props - Whether it is open, how to close it, and the commands.
 * @returns The dialog.
 */
export function ShortcutsDialog(props: ShortcutsDialogProps): ReactElement {
  const rows = [
    { hotkey: HOTKEYS.palette, label: "Open the command palette" },
    ...props.commands.flatMap((command) =>
      command.hotkey === undefined ? [] : [{ hotkey: command.hotkey, label: command.label }],
    ),
    ...VIEWER_KEYS.map((key) => ({ hotkey: key.keys, label: `${key.label} (on a model page)` })),
    ...NAVIGATION_KEYS.map((key) => ({ hotkey: key.keys, label: key.label })),
  ];

  return (
    <Modal onClose={props.onClose} opened={props.opened} size="lg" title="Keyboard shortcuts">
      <Table highlightOnHover verticalSpacing={6}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Action</Table.Th>
            <Table.Th>Keys</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <Table.Tr key={row.label}>
              <Table.Td>{row.label}</Table.Td>
              <Table.Td>
                <ShortcutKeys hotkey={row.hotkey} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Text c="dimmed" mt="sm" size="xs">
        Every other command is in the command palette.
      </Text>
    </Modal>
  );
}
