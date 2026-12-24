import { Button, Code, ScrollArea, Stack, Text, Title } from "@mantine/core";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import type { ReactElement } from "react";
import { documentPage } from "../../components/pages.css.ts";
import { scrollRegion } from "../../components/scroll-region.ts";
import { container } from "./experiments.css.ts";

/** The size of the run button's icon, in pixels. */
const ICON = 16;

/** The properties of {@link AskToRun}. */
interface AskToRunProps {
  readonly source: string;
  readonly onRun: () => void;
}

/**
 * What the page shows of an experiment on code that came with its link, before the user lets it run: the code, and the button that runs it.
 * @param props - The code and what runs it.
 * @returns The question.
 */
export function AskToRun(props: AskToRunProps): ReactElement {
  return (
    <div className={`${documentPage} ${container}`}>
      <Stack align="flex-start" gap="md">
        <Title order={1}>An experiment on a model written as code</Title>
        <Text maw="44rem">
          This model&apos;s code came with the link, so it runs only when you say so. Setting up the
          experiment runs it on this device, where it cannot read what this site has saved or use
          the network.
        </Text>
        <Button leftSection={<IconPlayerPlay aria-hidden size={ICON} />} onClick={props.onRun}>
          Run the code
        </Button>
        <ScrollArea.Autosize
          mah="60vh"
          type="auto"
          viewportProps={scrollRegion("The model's code")}
          w="100%"
        >
          <Code block>{props.source}</Code>
        </ScrollArea.Autosize>
      </Stack>
    </div>
  );
}
