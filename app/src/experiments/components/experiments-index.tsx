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
import { useState } from "react";
import type { ReactElement } from "react";
import { findModel, models } from "../../catalogue.ts";
import { card, cardGrid, documentPage } from "../../components/pages.css.ts";
import { newExperimentHash, presetHash } from "../../route.ts";
import { SEARCHERS } from "../experiment.ts";
import { PRESETS } from "../presets.ts";
import { panel } from "./experiments.css.ts";

const ICON = 18;

/**
 * The experiments page: the worked examples, each opening pre-filled and runnable in one click, and a new experiment on any model.
 * @returns The page.
 */
export function ExperimentsIndex(): ReactElement {
  const [model, setModel] = useState(models[0]?.id);
  const selectedModel = model === undefined ? undefined : findModel(model);

  return (
    <div className={documentPage}>
      <Stack gap="xs" mb="lg">
        <Title order={1} size="h2">
          Experiments
        </Title>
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
          <ul className={cardGrid}>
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
                setModel(event.currentTarget.value);
              }}
              size="xs"
              value={model}
            >
              {models.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.title}
                </option>
              ))}
            </NativeSelect>
            {model === undefined ? undefined : (
              <Button
                component="a"
                href={newExperimentHash(model)}
                rightSection={<IconArrowRight aria-hidden size={ICON - 2} />}
                size="xs"
              >
                Set up an experiment
              </Button>
            )}
          </Group>
          {selectedModel === undefined ? undefined : (
            <Text c="dimmed" size="xs">
              {selectedModel.summary} ({Object.keys(selectedModel.parameters).length} parameters)
            </Text>
          )}
        </Paper>
      </Stack>
    </div>
  );
}
