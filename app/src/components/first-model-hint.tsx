import { Alert, Paper, Popover, Text } from "@mantine/core";
import { useLocalStorage, useMediaQuery } from "@mantine/hooks";
import IconBulb from "@tabler/icons-react/icons/IconBulb";
import type { ReactElement } from "react";
import { NARROW_QUERY, useLayout } from "../workbench/layout.tsx";
import { phoneHint } from "./first-model-hint.css.ts";

const ICON = 16;
const HINT_WIDTH_PX = 440;
/** Where the browser keeps that the hint was closed, so it is shown until then and not again. */
const HINT_KEY = "motes-first-model-hint";

/**
 * How to begin a blank block model, until the user closes it. It floats over the stage beside the source, whose world is blank, since the panel below the stage has no height to spare for it above the blocks. A phone shows the source without the stage, so there it takes a place of its own above the blocks, which it speaks of and must not cover, and starts with their toolbox put away.
 * @returns The hint, or nothing once it was closed.
 */
export function FirstModelHint(): ReactElement | undefined {
  const { placement } = useLayout();
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const [closed, setClosed] = useLocalStorage({
    defaultValue: false,
    getInitialValueInEffect: false,
    key: HINT_KEY,
  });
  if (closed) {
    return undefined;
  }
  const hint = (
    <Alert
      closeButtonLabel="Close the hint"
      icon={<IconBulb aria-hidden size={ICON} />}
      onClose={() => {
        setClosed(true);
      }}
      p="xs"
      title="Start with a rule"
      variant="light"
      withCloseButton
    >
      <Text size="xs">
        {narrow ? "Press Toolbox, then drag" : "Drag"} blocks from the toolbox into the rule “step”:
        what it holds runs for every cell, once a tick. “set”, under Motes, writes a cell’s field
        “on”, which is the colour the world shows. Setup runs once, before the first tick.
      </Text>
    </Alert>
  );

  return narrow ? (
    <Paper className={phoneHint} shadow="md">
      {hint}
    </Paper>
  ) : (
    <Popover
      closeOnClickOutside={false}
      closeOnEscape={false}
      // Its anchor has no height, which would otherwise count as scrolled out of sight.
      hideDetached={false}
      opened
      position={placement.source === "bottom" ? "top-end" : "left-start"}
      shadow="md"
      width={HINT_WIDTH_PX}
      // The hint is beside the page's work and opened by nothing, so it is no dialog and its anchor no button.
      withRoles={false}
    >
      <Popover.Target>
        <div />
      </Popover.Target>
      <Popover.Dropdown p={0}>{hint}</Popover.Dropdown>
    </Popover>
  );
}
