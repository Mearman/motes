import {
  Badge,
  Button,
  Card,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from "@mantine/core";
import IconArrowRight from "@tabler/icons-react/icons/IconArrowRight";
import IconFlask from "@tabler/icons-react/icons/IconFlask";
import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { ModelReference } from "@mearman/motes/web";
import { findModel, models } from "../../catalogue.ts";
import { card, documentPage, rowGrid } from "../../components/pages.css.ts";
import { useExperimentHash } from "../../hooks/use-new-experiment.ts";
import { useMyModels } from "../../my-models/my-models.ts";
import { presetHash } from "../../route.ts";
import { documentModel } from "../../runtime/printed.ts";
import type { ViewedModel } from "../../runtime/printed.ts";
import { SEARCHERS } from "../experiment.ts";
import { PRESETS } from "../presets.ts";
import { panel } from "./experiments.css.ts";

const ICON = 18;

/** A model the list offers a new experiment on. */
interface Choice {
  /** What the list knows it by: an id of the library, or an id of My models after a prefix no library id has. */
  readonly key: string;
  readonly link: ModelReference;
  readonly model: ViewedModel;
}

/** What the key of a model of the user's own starts with. */
const MINE = "mine:";

/** The library's models as the list offers them. */
const LIBRARY: readonly Choice[] = models.map((model) => ({
  key: model.id,
  link: { id: model.id, kind: "id" },
  model,
}));

/** The properties of what shows one choice. */
interface ChoiceProps {
  readonly choice: Choice;
}

/**
 * The button that opens a new experiment on the chosen model, and what the model is.
 * @param props - The choice.
 * @returns The button's link, once its address is worked out.
 */
function SetUp(props: ChoiceProps): ReactElement | undefined {
  const href = useExperimentHash(props.choice.link);

  return href === undefined ? undefined : (
    <Button
      component="a"
      href={href}
      rightSection={<IconArrowRight aria-hidden size={ICON - 2} />}
      size="xs"
    >
      Set up an experiment
    </Button>
  );
}

function Option(props: ChoiceProps): ReactElement {
  const { key, model } = props.choice;

  return <option value={key}>{model.title}</option>;
}

/**
 * The experiments page: the worked examples, each opening pre-filled and runnable in one click, and a new experiment on any model of the library or of the user's own.
 * @returns The page.
 */
export function ExperimentsIndex(): ReactElement {
  const entries = useMyModels();
  const mine = useMemo(
    () =>
      entries.flatMap((entry): readonly Choice[] =>
        entry.kind === "model"
          ? [
              {
                key: `${MINE}${entry.id}`,
                link: { document: entry.document, kind: "document" },
                model: documentModel(entry.document),
              },
            ]
          : [],
      ),
    [entries],
  );
  const [chosen, setChosen] = useState(LIBRARY[0]?.key);
  const choice = [...LIBRARY, ...mine].find(({ key }) => key === chosen);

  return (
    <div className={documentPage}>
      <Stack gap="xs" mb="lg">
        <Title order={1}>Experiments</Title>
        <Text c="dimmed" maw="44rem">
          An experiment searches a model&apos;s parameters for the values that best meet your
          objectives, running the model many times in parallel workers on this device. Every
          experiment is a link: open it again to rerun the same search to the same results.
        </Text>
      </Stack>
      <Stack gap="xl">
        <section aria-labelledby="worked-examples">
          <Title id="worked-examples" mb="sm" order={2} size="h4">
            Worked examples
          </Title>
          <ul className={rowGrid}>
            {PRESETS.map((preset) => {
              const target = findModel(preset.experiment.model);
              const searcherLabel =
                SEARCHERS.find((entry) => entry.name === preset.experiment.searcher.name)?.label ??
                preset.experiment.searcher.name;
              const objectiveCount = preset.experiment.objectives.length;

              return (
                <li key={preset.id}>
                  <Card className={card} component="a" href={presetHash(preset.id)} withBorder>
                    <Group align="flex-start" gap="sm" wrap="nowrap">
                      <ThemeIcon radius="md" size="lg" variant="light">
                        <IconFlask aria-hidden size={ICON} />
                      </ThemeIcon>
                      <Text fw={650}>{preset.title}</Text>
                    </Group>
                    <Text c="dimmed" mt={6} size="sm">
                      {preset.question}
                    </Text>
                    <Group gap={6} mt="auto" pt="sm" wrap="wrap">
                      {target === undefined ? undefined : (
                        <Badge color="moss" size="xs" variant="light">
                          {target.title}
                        </Badge>
                      )}
                      <Badge color="gray" size="xs" variant="light">
                        {searcherLabel}
                      </Badge>
                      <Badge color="gray" size="xs" variant="light">
                        {preset.experiment.budget} runs
                      </Badge>
                      <Badge color="gray" size="xs" variant="light">
                        {objectiveCount} {objectiveCount === 1 ? "objective" : "objectives"}
                      </Badge>
                    </Group>
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>
        <Paper
          aria-labelledby="new-experiment"
          className={panel}
          component="section"
          maw="38rem"
          withBorder
        >
          <Title id="new-experiment" order={2} size="h4">
            A new experiment
          </Title>
          <Group align="end" gap="sm">
            <NativeSelect
              flex={1}
              label="Model"
              miw={0}
              onChange={(event) => {
                setChosen(event.currentTarget.value);
              }}
              size="xs"
              value={chosen}
            >
              {mine.length === 0 ? undefined : (
                <optgroup label="My models">
                  {mine.map((entry) => (
                    <Option choice={entry} key={entry.key} />
                  ))}
                </optgroup>
              )}
              <optgroup label="The library">
                {LIBRARY.map((entry) => (
                  <Option choice={entry} key={entry.key} />
                ))}
              </optgroup>
            </NativeSelect>
            {choice === undefined ? undefined : <SetUp choice={choice} />}
          </Group>
          {choice === undefined ? undefined : (
            <Text c="dimmed" size="xs">
              {choice.model.summary} ({Object.keys(choice.model.parameters).length} parameters)
            </Text>
          )}
        </Paper>
      </Stack>
    </div>
  );
}
