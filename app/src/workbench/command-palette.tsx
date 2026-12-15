import { Spotlight } from "@mantine/spotlight";
import type { SpotlightActionGroupData } from "@mantine/spotlight";
import IconAdjustmentsHorizontal from "@tabler/icons-react/icons/IconAdjustmentsHorizontal";
import IconBox from "@tabler/icons-react/icons/IconBox";
import IconCode from "@tabler/icons-react/icons/IconCode";
import IconFlask from "@tabler/icons-react/icons/IconFlask";
import IconKeyboard from "@tabler/icons-react/icons/IconKeyboard";
import IconLayout from "@tabler/icons-react/icons/IconLayout";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconMoon from "@tabler/icons-react/icons/IconMoon";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconPlayerSkipBack from "@tabler/icons-react/icons/IconPlayerSkipBack";
import IconPlayerTrackNext from "@tabler/icons-react/icons/IconPlayerTrackNext";
import IconPlayerTrackPrev from "@tabler/icons-react/icons/IconPlayerTrackPrev";
import IconSearch from "@tabler/icons-react/icons/IconSearch";
import IconSun from "@tabler/icons-react/icons/IconSun";
import type { ReactElement } from "react";
import type { Command } from "./commands.tsx";
import { HOTKEYS } from "./commands.tsx";
import { ShortcutKeys } from "./shortcut-keys.tsx";

/** The most actions the palette lists at once; typing narrows the rest. */
const LIMIT = 40;
const ICON = 16;

function iconFor(command: Command): ReactElement {
  if (command.id === "copy-link") {
    return <IconLink aria-hidden size={ICON} stroke={1.5} />;
  }
  if (command.id === "run-toggle") {
    return <IconPlayerPlay aria-hidden size={ICON} stroke={1.5} />;
  }
  if (command.id === "run-step") {
    return <IconPlayerTrackNext aria-hidden size={ICON} stroke={1.5} />;
  }
  if (command.id === "run-back") {
    return <IconPlayerTrackPrev aria-hidden size={ICON} stroke={1.5} />;
  }
  if (command.id === "run-reset") {
    return <IconPlayerSkipBack aria-hidden size={ICON} stroke={1.5} />;
  }
  if (command.id === "scheme-light") {
    return <IconSun aria-hidden size={ICON} stroke={1.5} />;
  }
  if (command.id === "scheme-dark") {
    return <IconMoon aria-hidden size={ICON} stroke={1.5} />;
  }
  if (command.group === "Go to") {
    return command.id === "go-experiments" ? (
      <IconFlask aria-hidden size={ICON} stroke={1.5} />
    ) : (
      <IconBox aria-hidden size={ICON} stroke={1.5} />
    );
  }
  if (command.group === "View") {
    return command.id.startsWith("editor-") || command.id.startsWith("dock-") ? (
      <IconCode aria-hidden size={ICON} stroke={1.5} />
    ) : (
      <IconLayout aria-hidden size={ICON} stroke={1.5} />
    );
  }
  const groupIcons: Readonly<Record<Exclude<Command["group"], "Go to" | "View">, ReactElement>> = {
    Appearance: <IconAdjustmentsHorizontal aria-hidden size={ICON} stroke={1.5} />,
    Experiments: <IconFlask aria-hidden size={ICON} stroke={1.5} />,
    Help: <IconKeyboard aria-hidden size={ICON} stroke={1.5} />,
    Run: <IconPlayerPlay aria-hidden size={ICON} stroke={1.5} />,
  };

  return groupIcons[command.group];
}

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
    const shown = command.hotkey ?? command.keys;
    const group = groups.get(command.group) ?? { actions: [], group: command.group };
    group.actions.push({
      id: command.id,
      label: command.label,
      leftSection: iconFor(command),
      onClick: command.run,
      ...(command.description === undefined ? {} : { description: command.description }),
      ...(command.keywords === undefined ? {} : { keywords: [...command.keywords] }),
      ...(shown === undefined ? {} : { rightSection: <ShortcutKeys hotkey={shown} /> }),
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
