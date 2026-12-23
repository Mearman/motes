import { Text } from "@mantine/core";
import { useEffect, useMemo, useRef } from "react";
import type { ReactElement } from "react";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { renderThumbnail } from "../thumbnail.ts";
import { thumbnail } from "./pages.css.ts";

/** The picture of a model, or why it could not be made. */
function attempt(model: ModelDefinition): ReturnType<typeof renderThumbnail> | string {
  try {
    return renderThumbnail(model);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The properties of {@link Thumbnail}. */
interface ThumbnailProps {
  readonly model: ModelDefinition;
}

/**
 * A model's picture a few ticks in, or why it could not be made.
 * @param props - The model.
 * @returns The picture.
 */
export function Thumbnail(props: ThumbnailProps): ReactElement {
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

  return typeof picture === "string" ? (
    <Text c="red" p="sm" size="xs">
      {picture}
    </Text>
  ) : (
    <canvas
      aria-hidden="true"
      className={thumbnail}
      height={picture.height}
      ref={canvas}
      width={picture.width}
    />
  );
}
