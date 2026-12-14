import { Group, Kbd } from "@mantine/core";
import type { ReactElement } from "react";

/** Whether the platform's command key is the Command key. */
const APPLE = /Mac|iPhone|iPad/u.test(globalThis.navigator.userAgent);

/** How each part of a hotkey is printed. */
const KEY_NAMES: Readonly<Record<string, string>> = {
  alt: APPLE ? "Option" : "Alt",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  arrowup: "Up",
  mod: APPLE ? "Cmd" : "Ctrl",
  shift: "Shift",
  space: "Space",
};

/**
 * The keys of a hotkey as the user presses them on this platform.
 * @param hotkey - Mantine's notation, such as `mod+K`; `shift+?` prints as `?`, which already needs Shift.
 * @returns The keys, in order.
 */
export function hotkeyParts(hotkey: string): readonly string[] {
  const parts = hotkey.split("+");
  const shown = parts.at(-1) === "?" ? ["?"] : parts;

  return shown.map((part) => KEY_NAMES[part.toLowerCase()] ?? part.toUpperCase());
}

/** The properties of {@link ShortcutKeys}. */
interface ShortcutKeysProps {
  readonly hotkey: string;
}

/**
 * A hotkey printed as keyboard keys.
 * @param props - The hotkey.
 * @returns The keys.
 */
export function ShortcutKeys(props: ShortcutKeysProps): ReactElement {
  return (
    <Group component="span" gap={4} wrap="nowrap">
      {hotkeyParts(props.hotkey).map((part) => (
        <Kbd key={part} size="xs">
          {part}
        </Kbd>
      ))}
    </Group>
  );
}
