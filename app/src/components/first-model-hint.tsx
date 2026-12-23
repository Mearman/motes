import { Alert, Text } from "@mantine/core";
import { useLocalStorage } from "@mantine/hooks";
import IconBulb from "@tabler/icons-react/icons/IconBulb";
import type { ReactElement } from "react";

const ICON = 16;
/** Where the browser keeps that the hint was closed, so it is shown until then and not again. */
const HINT_KEY = "motes-first-model-hint";

/**
 * How to begin a blank block model, above its editor until the user closes it.
 * @returns The hint, or nothing once it was closed.
 */
export function FirstModelHint(): ReactElement | undefined {
  const [closed, setClosed] = useLocalStorage({
    defaultValue: false,
    getInitialValueInEffect: false,
    key: HINT_KEY,
  });

  return closed ? undefined : (
    <Alert
      closeButtonLabel="Close the hint"
      icon={<IconBulb aria-hidden size={ICON} />}
      m="xs"
      onClose={() => {
        setClosed(true);
      }}
      p="xs"
      title="Start with a rule"
      variant="light"
      withCloseButton
    >
      <Text size="xs">
        Drag blocks from the toolbox into the rule “step”: what it holds runs for every cell, once a
        tick. “set”, under Motes, writes a cell’s field “on”, which is the colour the world shows.
        Setup runs once, before the first tick.
      </Text>
    </Alert>
  );
}
