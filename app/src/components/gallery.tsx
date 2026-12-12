import { Alert, Anchor, Box, Card, Group, Stack, Text, Title } from "@mantine/core";
import type { MantineColor } from "@mantine/core";
import { useEffect, useMemo, useRef } from "react";
import type { ReactElement } from "react";
import type { ModelCategory, ModelDefinition } from "@mearman/motes-wasm";
import { models } from "../catalogue.ts";
import { experimentsHash, modelHash } from "../route.ts";
import { renderThumbnail } from "../thumbnail.ts";
import { CATEGORY_TITLES } from "./categories.ts";
import {
  card,
  cardGrid,
  categoryDot,
  documentPage,
  thumbnail,
  thumbnailFrame,
} from "./pages.css.ts";

/** The colour of each category, as Scratch colours its block categories, so a family of models is recognisable at a glance. */
const CATEGORY_COLOURS: Readonly<Record<ModelCategory, MantineColor>> = {
  collective: "grape",
  ecology: "lime",
  fluids: "cyan",
  lattice: "indigo",
  plants: "teal",
  showcase: "orange",
  social: "pink",
};

/** The picture of a model, or why it could not be made. */
function attempt(model: ModelDefinition): ReturnType<typeof renderThumbnail> | string {
  try {
    return renderThumbnail(model);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function Thumbnail(props: { readonly model: ModelDefinition }): ReactElement {
  const { model } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const picture = useMemo(() => attempt(model), [model]);

  useEffect(() => {
    const element = canvas.current;
    if (element === null || typeof picture === "string") {
      return;
    }
    const context = element.getContext("2d");
    if (context === null) {
      return;
    }
    element.width = picture.width;
    element.height = picture.height;
    const image = new ImageData(picture.width, picture.height);
    image.data.set(picture.pixels);
    context.putImageData(image, 0, 0);
  }, [picture]);

  return (
    <Card.Section className={thumbnailFrame}>
      {typeof picture === "string" ? (
        <Text c="red" p="sm" size="xs">
          {picture}
        </Text>
      ) : (
        <canvas aria-hidden="true" className={thumbnail} ref={canvas} />
      )}
    </Card.Section>
  );
}

/**
 * Every model of the library, grouped by category, each card with a thumbnail of its initial state drawn through the same palettes and slices as the viewer.
 * @returns The gallery.
 */
export function Gallery(): ReactElement {
  const categories = [...new Set(models.map((model) => model.category))];

  return (
    <div className={documentPage}>
      <Stack gap="xs" mb="lg">
        <Title order={1} size="h2">
          Models
        </Title>
        <Text c="dimmed" maw="44rem">
          Open a model to watch it run, change its parameters and edit its source as blocks or as
          code, or <Anchor href={experimentsHash()}>run an experiment</Anchor> that searches a
          model&apos;s parameters for the values that best meet an objective.
        </Text>
      </Stack>
      {models.length === 0 ? (
        <Alert color="yellow" title="No models">
          The library registered no models, so there is nothing to open.
        </Alert>
      ) : undefined}
      <Stack gap="xl">
        {categories.map((category) => (
          <section aria-labelledby={`category-${category}`} key={category}>
            <Group gap="xs" mb="sm">
              <Box bg={`${CATEGORY_COLOURS[category]}.6`} className={categoryDot} />
              <Title id={`category-${category}`} order={2} size="h4">
                {CATEGORY_TITLES[category]}
              </Title>
            </Group>
            <ul className={cardGrid}>
              {models
                .filter((model) => model.category === category)
                .map((model) => (
                  <li key={model.id}>
                    <Card
                      className={card}
                      component="a"
                      href={modelHash(model.id)}
                      padding="md"
                      withBorder
                    >
                      <Thumbnail model={model} />
                      <Text fw={650} mt="sm">
                        {model.title}
                      </Text>
                      <Text c="dimmed" lineClamp={3} mt={4} size="sm">
                        {model.summary}
                      </Text>
                    </Card>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </Stack>
    </div>
  );
}
