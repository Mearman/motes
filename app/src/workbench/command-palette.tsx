import { Spotlight } from "@mantine/spotlight";
import type { SpotlightActionGroupData } from "@mantine/spotlight";
import { IconSearch } from "@tabler/icons-react";
import type { ReactElement } from "react";
import type { Command } from "./commands.tsx";
import { HOTKEYS } from "./commands.tsx";
import { ShortcutKeys } from "./shortcut-keys.tsx";

/** The most actions the palette lists at once; typing narrows the rest. */
const LIMIT = 40;

/** The properties of {@link CommandPalette}. */
interface CommandPaletteProps {
  readonly commands: readonly Command[];
}

/**
 * The command palette: every command, grouped and searchable, opened with Ctrl+K or Cmd+K from anywhere, editors included.
 * @param props - The commands.
 * @returns The palette.
 */
export function CommandPalette(props: CommandPaletteProps): ReactElement {
  const groups = new Map<string, SpotlightActionGroupData>();
  for (const command of props.commands) {
    const group = groups.get(command.group) ?? { actions: [], group: command.group };
    group.actions.push({
      id: command.id,
      label: command.label,
      onClick: command.run,
      ...(command.description === undefined ? {} : { description: command.description }),
      ...(command.keywords === undefined ? {} : { keywords: [...command.keywords] }),
      ...(command.hotkey === undefined
        ? {}
        : { rightSection: <ShortcutKeys hotkey={command.hotkey} /> }),
    });
    groups.set(command.group, group);
  }

  return (
    <Spotlight
      actions={[...groups.values()]}
      highlightQuery
      limit={LIMIT}
      nothingFound="No command or model matches."
      scrollable
      searchProps={{
        "aria-label": "Search commands and models",
        leftSection: <IconSearch aria-hidden size={18} stroke={1.5} />,
        placeholder: "Search commands and models",
      }}
      shortcut={HOTKEYS.palette}
      tagsToIgnore={[]}
      triggerOnContentEditable
    />
  );
}
