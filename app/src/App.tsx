import { lazy, Suspense, useEffect, useMemo } from "react";
import type { ReactElement } from "react";
import { Gallery } from "./components/gallery.tsx";
import { ModelPage } from "./components/model-page.tsx";
import { DocumentSkeleton, PageErrorBoundary, ProblemState } from "./components/states.tsx";
import { useUpdateNotice } from "./components/update-prompt.tsx";
import { findPreset } from "./experiments/presets.ts";
import { useHash } from "./hooks/use-hash.ts";
import { awaitedHeading } from "./page-heading.ts";
import { parseRoute } from "./route.ts";
import type { Route } from "./route.ts";
import { LayoutProvider } from "./workbench/layout.tsx";
import { useWorkbenchStatus } from "./workbench/status-store.ts";
import { Workbench } from "./workbench/workbench.tsx";

/** The experiments, loaded apart from the viewer since most visits never open them. */
const ExperimentPage = lazy(async () => {
  const module = await import("./experiments/components/experiment-page.tsx");

  return { default: module.ExperimentPage };
});
const ExperimentsIndex = lazy(async () => {
  const module = await import("./experiments/components/experiments-index.tsx");

  return { default: module.ExperimentsIndex };
});

const MyModelsPage = lazy(async () => {
  const module = await import("./components/my-models-page.tsx");

  return { default: module.MyModelsPage };
});

/** What every title of the document ends with, and the whole title of the gallery. */
const APP = "motes";

/**
 * The title of the document on a page, so history and tabs say where they lead.
 * @param route - The page's route.
 * @param openModelTitle - The title of the model that is open, or undefined while none is.
 * @returns The title.
 */
function titleFor(route: Route, openModelTitle: string | undefined): string {
  switch (route.kind) {
    case "gallery":
      return APP;
    case "unknown":
      return `Page not found · ${APP}`;
    case "my-model":
    case "run":
      return `${openModelTitle ?? awaitedHeading(route)} · ${APP}`;
    case "new-model":
      return `${openModelTitle ?? "New block model"} · ${APP}`;
    case "preset":
      return `${findPreset(route.id)?.title ?? awaitedHeading(route)} · ${APP}`;
    case "experiment":
    case "experiments":
    case "model":
    case "my-models":
    case "new-experiment":
    case "new-own-experiment":
      return `${awaitedHeading(route)} · ${APP}`;
    default:
      throw new Error(`Unknown route ${JSON.stringify(route satisfies never)}`);
  }
}

function Page(props: { readonly route: Route }): ReactElement {
  const { route } = props;
  switch (route.kind) {
    case "gallery":
      return <Gallery />;
    case "model":
    case "my-model":
    case "new-model":
    case "run":
      return <ModelPage route={route} />;
    case "my-models":
      return (
        <Suspense
          fallback={<DocumentSkeleton heading={awaitedHeading(route)} label="Loading my models" />}
        >
          <MyModelsPage />
        </Suspense>
      );
    case "experiments":
      return (
        <Suspense
          fallback={
            <DocumentSkeleton heading={awaitedHeading(route)} label="Loading the experiments" />
          }
        >
          <ExperimentsIndex />
        </Suspense>
      );
    case "experiment":
    case "new-experiment":
    case "new-own-experiment":
    case "preset":
      return (
        <Suspense
          fallback={
            <DocumentSkeleton heading={awaitedHeading(route)} label="Loading the experiment" />
          }
        >
          <ExperimentPage route={route} />
        </Suspense>
      );
    case "unknown":
      return <ProblemState message={`There is nothing at ${route.hash}.`} title="Page not found" />;
  }
}

/**
 * The application: the workbench around the page the address names.
 * @returns The page content.
 */
export function App(): ReactElement {
  const hash = useHash();
  // The route is parsed once per fragment the user arrives at. The viewer rewrites the fragment in place without a hashchange event, so it never reopens itself.
  const route = useMemo(() => parseRoute(hash), [hash]);
  const { model: openModel } = useWorkbenchStatus();
  useUpdateNotice();
  useEffect(() => {
    document.title = titleFor(route, openModel?.title);
  }, [openModel?.title, route]);

  return (
    <LayoutProvider>
      <Workbench route={route}>
        <PageErrorBoundary key={hash}>
          <Page key={hash} route={route} />
        </PageErrorBoundary>
      </Workbench>
    </LayoutProvider>
  );
}
