import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  CloseButton,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import IconArrowRight from "@tabler/icons-react/icons/IconArrowRight";
import IconDeviceFloppy from "@tabler/icons-react/icons/IconDeviceFloppy";
import IconFlask from "@tabler/icons-react/icons/IconFlask";
import IconSearch from "@tabler/icons-react/icons/IconSearch";
import { useState } from "react";
import type { ReactElement } from "react";
import type { ModelCategory } from "@mearman/motes-wasm";
import { models } from "../catalogue.ts";
import { experimentsHash, modelHash, myModelsHash } from "../route.ts";
import { templateLoader } from "../templates.ts";
import { CATEGORY_COLOURS, CATEGORY_TITLES } from "./categories.ts";
import {
  card,
  cardArrow,
  cardFacts,
  cardFooter,
  cardGrid,
  categoryDot,
  documentPage,
  gallerySearch,
  thumbnailFrame,
} from "./pages.css.ts";
import { Thumbnail } from "./thumbnail.tsx";

const ICON = 15;

/**
 * Every model of the library, grouped by category, with on-page filtering, category chips, and a thumbnail of each model's initial state.
 * @returns The gallery.
 */
export function Gallery(): ReactElement {
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<ModelCategory | "all">("all");
  const allCategories = [...new Set(models.map((model) => model.category))];
  const needle = query.trim().toLowerCase();
  const filtered = models.filter((model) => {
    if (selectedCategory !== "all" && model.category !== selectedCategory) {
      return false;
    }
    if (needle === "") {
      return true;
    }

    return `${model.title} ${model.summary} ${CATEGORY_TITLES[model.category]}`
      .toLowerCase()
      .includes(needle);
  });
  const categories = [...new Set(filtered.map((model) => model.category))];

  return (
    <div className={documentPage}>
      <Stack gap="md" mb="lg">
        <Group align="flex-start" gap="md" justify="space-between" wrap="wrap">
          <Stack gap="xs" maw="44rem">
            <Group align="center" gap="xs">
              <Title order={1}>Models</Title>
              <Badge color="gray" size="sm" variant="light">
                {models.length} models
              </Badge>
            </Group>
            <Text c="dimmed">
              Open a model to watch it run, change its parameters and edit its source as blocks or
              as code, or <Anchor href={experimentsHash()}>run an experiment</Anchor> that searches
              a model&apos;s parameters for the values that best meet an objective.{" "}
              <Anchor href={myModelsHash()}>My models</Anchor> holds the ones you make.
            </Text>
          </Stack>
          <Group gap="xs">
            <Button
              component="a"
              href={myModelsHash()}
              leftSection={<IconDeviceFloppy aria-hidden size={ICON} />}
              rightSection={<IconArrowRight aria-hidden size={ICON} />}
              size="xs"
              variant="light"
            >
              My models
            </Button>
            <Button
              component="a"
              href={experimentsHash()}
              leftSection={<IconFlask aria-hidden size={ICON} />}
              rightSection={<IconArrowRight aria-hidden size={ICON} />}
              size="xs"
              variant="light"
            >
              Experiments
            </Button>
          </Group>
        </Group>
        {models.length > 0 ? (
          <Group align="center" gap="xs" wrap="wrap">
            <TextInput
              aria-label="Filter gallery models"
              className={gallerySearch}
              leftSection={<IconSearch aria-hidden size={ICON} stroke={1.5} />}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && query !== "") {
                  event.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder="Filter models by name or topic"
              rightSection={
                query === "" ? undefined : (
                  <CloseButton
                    aria-label="Clear gallery filter"
                    onClick={() => {
                      setQuery("");
                    }}
                    size="sm"
                  />
                )
              }
              size="xs"
              value={query}
            />
            <Group gap={6} role="group" aria-label="Filter by category" wrap="wrap">
              <Button
                aria-pressed={selectedCategory === "all"}
                color={selectedCategory === "all" ? "moss" : "gray"}
                onClick={() => {
                  setSelectedCategory("all");
                }}
                size="compact-sm"
                variant={selectedCategory === "all" ? "light" : "default"}
              >
                All
              </Button>
              {allCategories.map((category) => (
                <Button
                  aria-pressed={selectedCategory === category}
                  color={selectedCategory === category ? CATEGORY_COLOURS[category] : "gray"}
                  key={category}
                  leftSection={
                    <Box bg={`${CATEGORY_COLOURS[category]}.6`} className={categoryDot} />
                  }
                  onClick={() => {
                    setSelectedCategory(selectedCategory === category ? "all" : category);
                  }}
                  size="compact-sm"
                  variant={selectedCategory === category ? "light" : "default"}
                >
                  {CATEGORY_TITLES[category]}
                </Button>
              ))}
            </Group>
          </Group>
        ) : undefined}
      </Stack>
      {models.length === 0 ? (
        <Alert color="yellow" title="No models">
          The library registered no models, so there is nothing to open.
        </Alert>
      ) : filtered.length === 0 ? (
        <Paper p="lg" radius="md" withBorder>
          <Group justify="space-between" wrap="wrap">
            <Text c="dimmed" size="sm">
              No models match the current filter.
            </Text>
            <Button
              onClick={() => {
                setQuery("");
                setSelectedCategory("all");
              }}
              size="xs"
              variant="default"
            >
              Show all models
            </Button>
          </Group>
        </Paper>
      ) : undefined}
      <Stack gap="xl">
        {categories.map((category) => {
          const entries = filtered.filter((model) => model.category === category);

          return (
            <section aria-labelledby={`category-${category}`} key={category}>
              <Group gap="xs" mb="sm">
                <Box bg={`${CATEGORY_COLOURS[category]}.6`} className={categoryDot} />
                <Title id={`category-${category}`} order={2} size="h4">
                  {CATEGORY_TITLES[category]}
                </Title>
                <Text c="dimmed" size="xs">
                  {entries.length}
                </Text>
              </Group>
              <ul className={cardGrid}>
                {entries.map((model) => {
                  const paramCount = Object.keys(model.parameters).length;

                  return (
                    <li key={model.id}>
                      <Card
                        className={card}
                        component="a"
                        href={modelHash(model.id)}
                        padding="md"
                        withBorder
                      >
                        {/* The section is the card's own child, which is how Mantine finds its first section and draws it to the card's top edge. */}
                        <Card.Section className={thumbnailFrame}>
                          <Thumbnail model={model} />
                        </Card.Section>
                        <Text fw={650} mt="sm">
                          {model.title}
                        </Text>
                        <Text c="dimmed" lineClamp={3} mb="sm" mt={4} size="sm">
                          {model.summary}
                        </Text>
                        <div className={cardFooter}>
                          <div className={cardFacts}>
                            <span>
                              {paramCount} {paramCount === 1 ? "parameter" : "parameters"}
                            </span>
                            {templateLoader(model.id) === undefined ? undefined : (
                              <Badge color="violet" size="xs" variant="light">
                                Blocks
                              </Badge>
                            )}
                            {model.agentLayers.length > 0 ? (
                              <Badge color="moss" size="xs" variant="light">
                                Agents
                              </Badge>
                            ) : undefined}
                          </div>
                          <IconArrowRight aria-hidden className={cardArrow} size={ICON} />
                        </div>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </Stack>
    </div>
  );
}
