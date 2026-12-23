import { lazy, Suspense, useEffect, useMemo } from "react";
import type { ReactElement } from "react";
import { findModel } from "./catalogue.ts";
import { Gallery } from "./components/gallery.tsx";
import { ModelPage } from "./components/model-page.tsx";
import { DocumentSkeleton, PageErrorBoundary, ProblemState } from "./components/states.tsx";
import { useUpdateNotice } from "./components/update-prompt.tsx";
import { findPreset } from "./experiments/presets.ts";
import { useHash } from "./hooks/use-hash.ts";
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

/** The title of the document on each kind of page, so history and tabs say where they lead. */
const DOCUMENT_TITLES: Readonly<Record<Route["kind"], string>> = {
  experiment: "Experiment · motes",
  experiments: "Experiments · motes",
  gallery: "motes",
  model: "Model · motes",
  "my-model": "Model · motes",
  "my-models": "My models · motes",
  "new-experiment": "Experiment · motes",
  "new-model": "New block model · motes",
  "new-own-experiment": "Experiment · motes",
  preset: "Experiment · motes",
  run: "Model · motes",
  unknown: "Page not found · motes",
};

function titleFor(route: Route, openModelTitle: string | undefined): string {
  switch (route.kind) {
    case "model": {
      const model = findModel(route.id);

      return model === undefined ? DOCUMENT_TITLES.model : `${model.title} · motes`;
    }
    case "my-model":
    case "new-model":
    case "run":
      return openModelTitle === undefined
        ? DOCUMENT_TITLES[route.kind]
        : `${openModelTitle} · motes`;
    case "new-experiment": {
      const model = findModel(route.model);

      return model === undefined
        ? DOCUMENT_TITLES["new-experiment"]
        : `Experiment: ${model.title} · motes`;
    }
    case "preset": {
      const preset = findPreset(route.id);

      return preset === undefined ? DOCUMENT_TITLES.preset : `${preset.title} · motes`;
    }
    case "experiment":
    case "experiments":
    case "gallery":
    case "my-models":
    case "new-own-experiment":
    case "unknown":
      break;
  }

  return DOCUMENT_TITLES[route.kind];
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
        <Suspense fallback={<DocumentSkeleton label="Loading my models" />}>
          <MyModelsPage />
        </Suspense>
      );
    case "experiments":
      return (
        <Suspense fallback={<DocumentSkeleton label="Loading the experiments" />}>
          <ExperimentsIndex />
        </Suspense>
      );
    case "experiment":
    case "new-experiment":
    case "new-own-experiment":
    case "preset":
      return (
        <Suspense fallback={<DocumentSkeleton label="Loading the experiment" />}>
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
