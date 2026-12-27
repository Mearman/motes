import { Text, TextInput } from "@mantine/core";
import type { MantineSize } from "@mantine/core";
import { useId, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode } from "react";
import { readEntry } from "../number-entry.ts";
import type { EntryLimits } from "../number-entry.ts";
import { refusal } from "./number-entry-field.css.ts";

/** The properties of {@link NumberEntryField}. */
export interface NumberEntryFieldProps {
  /** The accessible name, where the field has no label of its own. */
  readonly "aria-label"?: string;
  /** What the field sets, as the start of the message that says what it takes ("The seed"). */
  readonly subject: string;
  /** The numbers the field takes. */
  readonly limits: EntryLimits;
  /** The number the field sets, which the field shows unless the user is mid-way through typing another. */
  readonly value: number;
  /** Called with each number the user types that the field takes; text it does not take is never passed on. */
  readonly onValue: (value: number) => void;
  readonly className?: string;
  readonly id?: string;
  readonly leftSection?: ReactNode;
  readonly leftSectionWidth?: number;
  readonly rightSection?: ReactNode;
  readonly size?: MantineSize;
}

/**
 * A field for one number that refuses what it cannot take: text that is not a number, a fraction where it takes whole numbers, a number outside its limits. A refusal marks the field invalid, says what it takes in a message on a line of its own under the row the field is in, which covers nothing, and leaves the number it sets as it was, instead of changing what was typed into something else. The field follows `value` when something else changes it.
 * @param props - The limits, the number and the handler of a valid entry.
 * @returns The field, and its message while an entry is refused, for a row that wraps.
 */
export function NumberEntryField(props: NumberEntryFieldProps): ReactElement {
  const { limits, onValue, subject, value, ...rest } = props;
  const [draft, setDraft] = useState(String(value));
  const [seen, setSeen] = useState(value);
  const entry = readEntry(draft, limits, subject);
  // Another control changed the number (a reroll, a reset, a link), so the field shows it; a draft that reads as that number already is left as typed, so "007" is not rewritten while it is typed.
  if (value !== seen) {
    setSeen(value);
    if (entry.kind !== "value" || entry.value !== value) {
      setDraft(String(value));
    }
  }
  const messageId = useId();
  const refused = entry.kind === "refused";

  return (
    <>
      <TextInput
        {...rest}
        aria-describedby={refused ? messageId : undefined}
        autoComplete="off"
        error={refused}
        inputMode={limits.whole ? "numeric" : "decimal"}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setDraft(text);
          const next = readEntry(text, limits, subject);
          if (next.kind === "value") {
            onValue(next.value);
          }
        }}
        onKeyDown={(event: KeyboardEvent) => {
          // The viewer plays and steps on the space bar and the arrow keys anywhere on its page; a key meant for a control stops at the control.
          event.stopPropagation();
        }}
        spellCheck={false}
        value={draft}
      />
      {refused ? (
        <Text c="red" className={refusal} component="span" id={messageId} role="alert" size="xs">
          {entry.message}
        </Text>
      ) : undefined}
    </>
  );
}
