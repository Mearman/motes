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
 * A key with no name of its own, printed in the one style of the others: a single character in capitals, a longer name with a capital and the rest small.
 * @param key - The key as the notation spells it.
 * @returns The key as printed.
 */
function printedKey(key: string): string {
  return key.length === 1
    ? key.toUpperCase()
    : `${key.charAt(0).toUpperCase()}${key.slice(1).toLowerCase()}`;
}

/**
 * The keys of a hotkey as the user presses them on this platform.
 * @param hotkey - Mantine's notation, such as `mod+K`; `shift+?` prints as `?`, which already needs Shift.
 * @returns The keys, in order.
 */
export function hotkeyParts(hotkey: string): readonly string[] {
  const parts = hotkey.split("+");
  const shown = parts.at(-1) === "?" ? ["?"] : parts;

  return shown.map((part) => KEY_NAMES[part.toLowerCase()] ?? printedKey(part));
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
