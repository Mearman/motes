import { Box, Button, SegmentedControl } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconFlask } from "@tabler/icons-react";
import { lazy, Suspense, useEffect, useId, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import type { ModelDefinition } from "@mearman/motes-wasm";
import type { ViewerState } from "@mearman/motes/web";
import { openRoute } from "../open.ts";
import type { Opened } from "../open.ts";
import { newExperimentHash } from "../route.ts";
import type { Route } from "../route.ts";
import { SOURCE_WIDTH, useLayout } from "../workbench/layout.tsx";
import type { ModelView } from "../workbench/layout.tsx";
import { log } from "../workbench/output-log.ts";
import { Splitter } from "../workbench/splitter.tsx";
import { setOpenModel } from "../workbench/status-store.ts";
import { NARROW_QUERY } from "../workbench/workbench.tsx";
import { Contained } from "./error-boundary.tsx";
import type { ModelSource as ModelSourceComponent } from "./model-source.tsx";
import { LoadingState, ProblemState } from "./states.tsx";
import { fullPane, page, panes, sourcePane, stagePane } from "./pages.css.ts";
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

/** The class the stylesheet of the components not yet on the theme is scoped to, so its rules reach only them. */
const LEGACY = "legacy-ui";

const ICON = 16;

/** The properties of the model page. */
interface ModelPageProps {
  /** A route that names a model or holds a stored state. */
  readonly route: Extract<Route, { kind: "model" | "run" }>;
}

/** The properties of {@link Stage}. */
interface StageProps {
  readonly model: ModelDefinition;
  readonly state: ViewerState;
}

/**
 * The running model, with a link to search its parameters.
 * @param props - The model and the state it opens at.
 * @returns The stage.
 */
function Stage(props: StageProps): ReactElement {
  return (
    <>
      <div className={LEGACY}>
        <Viewer initial={props.state} model={props.model} />
      </div>
      <Button
        component="a"
        href={newExperimentHash(props.model.id)}
        leftSection={<IconFlask aria-hidden size={ICON} />}
        mt="md"
        size="xs"
        variant="light"
      >
        Search this model&apos;s parameters in an experiment
      </Button>
    </>
  );
}

/** The properties of {@link Source}. */
interface SourceProps {
  readonly model: ModelDefinition;
}

/**
 * The model's source, as blocks or as code.
 * @param props - The model.
 * @returns The source.
 */
function Source(props: SourceProps): ReactElement {
  const [ModelSource, setModelSource] = useState(lazySource);

  return (
    <div className={LEGACY}>
      <Contained
        name="The editor"
        onRetry={() => {
          setModelSource(lazySource);
        }}
      >
        <Suspense fallback={<LoadingState label="Loading the editor" />}>
          <ModelSource model={props.model} />
        </Suspense>
      </Contained>
    </div>
  );
}

/**
 * Opens a route to a model and lays out the running model and its source as the workbench's layout says: side by side with a separator between them, or one at a time; a narrow screen shows one at a time behind tabs. Both stay mounted, so switching never stops the simulation or loses an edit.
 * @param props - The route.
 * @returns The page.
 */
export function ModelPage(props: ModelPageProps): ReactElement {
  const { route } = props;
  const [opened, setOpened] = useState<Opened>();
  const layout = useLayout();
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const [narrowView, setNarrowView] = useState<Exclude<ModelView, "split">>("stage");
  const sourceId = useId();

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

  useEffect(() => {
    if (opened === undefined) {
      return undefined;
    }
    if (opened.kind === "problem") {
      log("problem", `${opened.title}: ${opened.message}`);

      return undefined;
    }
    setOpenModel({ engine: opened.state.engine, id: opened.model.id, title: opened.model.title });
    log("info", `Opened ${opened.model.title}.`);

    return () => {
      setOpenModel(undefined);
    };
  }, [opened]);

  if (opened === undefined) {
    return <LoadingState label="Opening the model" />;
  }
  if (opened.kind === "problem") {
    return <ProblemState message={opened.message} title={opened.title} />;
  }
  const { model, state } = opened;

  // A narrow screen shows one pane at a time and leaves the wider layout as the user set it. One tree serves both, so crossing the breakpoint never restarts the simulation.
  const view: ModelView = narrow ? narrowView : layout.modelView;

  return (
    <div className={page}>
      {narrow ? (
        <SegmentedControl
          aria-label="Show"
          data={[
            { label: "Model", value: "stage" },
            { label: "Source", value: "source" },
          ]}
          fullWidth
          m="sm"
          mb={0}
          onChange={(value) => {
            setNarrowView(value === "source" ? "source" : "stage");
          }}
          value={narrowView}
        />
      ) : undefined}
      <div className={panes}>
        <Box
          aria-label="Source pane"
          className={view === "split" ? sourcePane : fullPane}
          component="section"
          hidden={view === "stage"}
          id={sourceId}
          w={view === "split" ? layout.sourceWidth : undefined}
        >
          <Source model={model} />
        </Box>
        {view === "split" ? (
          <Splitter
            controls={sourceId}
            direction={1}
            label="Resize the source pane"
            onResize={layout.setSourceWidth}
            orientation="vertical"
            size={{ max: SOURCE_WIDTH.max, min: SOURCE_WIDTH.min, value: layout.sourceWidth }}
          />
        ) : undefined}
        <section
          aria-label="Model pane"
          className={view === "split" ? stagePane : fullPane}
          hidden={view === "source"}
        >
          <Stage model={model} state={state} />
        </section>
      </div>
    </div>
  );
}
