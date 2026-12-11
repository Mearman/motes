import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { openRoute } from "../open.ts";
import type { Opened } from "../open.ts";
import type { Route } from "../route.ts";
import { ModelSource } from "./model-source.tsx";
import { Viewer } from "./viewer.tsx";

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
      <ModelSource model={opened.model} />
    </>
  );
}
