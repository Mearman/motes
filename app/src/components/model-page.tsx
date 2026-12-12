import { lazy, Suspense, useEffect, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import { openRoute } from "../open.ts";
import type { Opened } from "../open.ts";
import { newExperimentHash } from "../route.ts";
import type { Route } from "../route.ts";
import { Contained } from "./error-boundary.tsx";
import type { ModelSource as ModelSourceComponent } from "./model-source.tsx";
import { Viewer } from "./viewer.tsx";

/**
 * The model's source in the block editor, loaded apart from the viewer: the editor brings Blockly and the TypeScript compiler, which the viewer does not need. React keeps a failed load, so trying again needs a new component.
 * @returns The lazily loaded component.
 */
function lazySource(): LazyExoticComponent<typeof ModelSourceComponent> {
  return lazy(async () => {
    const module = await import("./model-source.tsx");

    return { default: module.ModelSource };
  });
}

/** The properties of the model page. */
interface ModelPageProps {
  /** A route that names a model or holds a stored state. */
  readonly route: Extract<Route, { kind: "model" | "run" }>;
}

/**
 * Opens a route to a model, showing the viewer or, for a link that cannot be opened, a message with a way back.
 * @param props - The route.
 * @returns The page.
 */
export function ModelPage(props: ModelPageProps): ReactElement {
  const { route } = props;
  const [opened, setOpened] = useState<Opened>();
  const [ModelSource, setModelSource] = useState(lazySource);

  useEffect(() => {
    let current = true;
    void openRoute(route).then((result) => {
      if (current) {
        setOpened(result);
      }
    });

    return () => {
      current = false;
    };
  }, [route]);

  if (opened === undefined) {
    return <p role="status">Opening the model.</p>;
  }
  if (opened.kind === "problem") {
    return (
      <div className="problem-page" role="alert">
        <h1>{opened.title}</h1>
        <p>{opened.message}</p>
        <p>
          <a href="#/">Back to the models</a>
        </p>
      </div>
    );
  }

  return (
    <>
      <Viewer initial={opened.state} model={opened.model} />
      <p>
        <a href={newExperimentHash(opened.model.id)}>
          Search this model&apos;s parameters in an experiment
        </a>
      </p>
      <Contained
        name="The editor"
        onRetry={() => {
          setModelSource(lazySource);
        }}
      >
        <Suspense fallback={<p role="status">Loading the editor.</p>}>
          <ModelSource model={opened.model} />
        </Suspense>
      </Contained>
    </>
  );
}
