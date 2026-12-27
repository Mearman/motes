import { Stack, Text, Textarea } from "@mantine/core";
import type { ReactNode } from "react";

/** The most lines of the text shown at once; the rest of a longer one scrolls. */
const MAX_LINES = 4;

/**
 * A message with text to copy by hand under it, all of it selected as soon as its field has the focus.
 * @param message - The message.
 * @param text - The text.
 * @returns Both.
 */
export function offeredText(message: string, text: string): ReactNode {
  return (
    <Stack gap={6}>
      <Text component="span" inherit>
        {message}
      </Text>
      <Textarea
        aria-label="Text to copy"
        autosize
        maxRows={MAX_LINES}
        onFocus={(event) => {
          event.currentTarget.select();
        }}
        readOnly
        size="xs"
        value={text}
      />
    </Stack>
  );
}
