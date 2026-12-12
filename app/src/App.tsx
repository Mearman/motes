import { lazy, Suspense, useMemo } from "react";
import type { ReactElement } from "react";
import { Gallery } from "./components/gallery.tsx";
import { ModelPage } from "./components/model-page.tsx";
import { UpdatePrompt } from "./components/update-prompt.tsx";
import { useHash } from "./hooks/use-hash.ts";
import { experimentsHash, parseRoute } from "./route.ts";
import type { Route } from "./route.ts";

/** The experiments, loaded apart from the viewer since most visits never open them. */
const ExperimentPage = lazy(async () => {
  const module = await import("./experiments/components/experiment-page.tsx");

  return { default: module.ExperimentPage };
});
const ExperimentsIndex = lazy(async () => {
  const module = await import("./experiments/components/experiments-index.tsx");

  return { default: module.ExperimentsIndex };
});

function Page(props: { readonly route: Route }): ReactElement {
  const { route } = props;
  switch (route.kind) {
    case "gallery":
      return <Gallery />;
    case "model":
    case "run":
      return <ModelPage route={route} />;
    case "experiments":
      return (
        <Suspense fallback={<p role="status">Loading the experiments.</p>}>
          <ExperimentsIndex />
        </Suspense>
      );
    case "experiment":
    case "new-experiment":
    case "preset":
      return (
        <Suspense fallback={<p role="status">Loading the experiment.</p>}>
          <ExperimentPage route={route} />
        </Suspense>
      );
    case "unknown":
      return (
        <div className="problem-page" role="alert">
          <h1>Page not found</h1>
          <p>There is nothing at {route.hash}.</p>
          <p>
            <a href="#/">Back to the models</a>
          </p>
        </div>
      );
  }
}

/**
 * The application: a header, the offline and update notice under it, and the page the address names.
 * @returns The page content.
 */
export function App(): ReactElement {
  const hash = useHash();
  // The route is parsed once per fragment the user arrives at. The viewer rewrites the fragment in place without a hashchange event, so it never reopens itself.
  const route = useMemo(() => parseRoute(hash), [hash]);

  return (
    <>
      <header className="site-header">
        <a className="brand" href="#/">
          motes
        </a>
        <nav aria-label="Main">
          <a href="#/">Models</a>
          <a href={experimentsHash()}>Experiments</a>
        </nav>
      </header>
      <UpdatePrompt />
      <main>
        <Page key={hash} route={route} />
      </main>
    </>
  );
}
