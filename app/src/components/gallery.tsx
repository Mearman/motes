import { useEffect, useMemo, useRef } from "react";
import type { ReactElement } from "react";
import type { ModelCategory, ModelDefinition } from "@mearman/motes-wasm";
import { models } from "../catalogue.ts";
import { experimentsHash, modelHash } from "../route.ts";
import { renderThumbnail } from "../thumbnail.ts";

const CATEGORY_TITLES: Readonly<Record<ModelCategory, string>> = {
  collective: "Collective behaviour",
  ecology: "Ecology",
  fluids: "Fluids",
  lattice: "Lattices",
  plants: "Plants",
  showcase: "Showcase",
  social: "Social",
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

  return typeof picture === "string" ? (
    <p className="problem">{picture}</p>
  ) : (
    <canvas aria-hidden="true" className="thumbnail pixel-canvas" ref={canvas} />
  );
}

/**
 * Every model of the library, grouped by category, each with a thumbnail of its initial state drawn through the same palettes and slices as the viewer.
 * @returns The gallery.
 */
export function Gallery(): ReactElement {
  const categories = [...new Set(models.map((model) => model.category))];

  return (
    <div className="gallery">
      <h1>Models</h1>
      <p>
        Open a model to watch it run, or <a href={experimentsHash()}>run an experiment</a> that
        searches a model&apos;s parameters for the values that best meet an objective.
      </p>
      {categories.map((category) => (
        <section aria-labelledby={`category-${category}`} key={category}>
          <h2 id={`category-${category}`}>{CATEGORY_TITLES[category]}</h2>
          <ul className="cards">
            {models
              .filter((model) => model.category === category)
              .map((model) => (
                <li key={model.id}>
                  <a className="card" href={modelHash(model.id)}>
                    <Thumbnail model={model} />
                    <span className="card-title">{model.title}</span>
                    <span className="card-summary">{model.summary}</span>
                  </a>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
