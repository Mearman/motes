import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { usePaneChoice } from "../document-editor/pane-choice.ts";
import { panesOfLetters } from "../document-editor/panes.ts";
import { openRoute } from "../open.ts";
import { printedModel } from "../runtime/printed.ts";
import type { PrintedModel } from "../runtime/printed.ts";
import type { MotesDocument } from "@mearman/motes/document";
import type { Opened } from "../open.ts";
import type { Route } from "../route.ts";
import { useLayout } from "../workbench/layout.tsx";
import { log } from "../workbench/output-log.ts";
import { setOpenModel } from "../workbench/status-store.ts";
import { Contained } from "./error-boundary.tsx";
import type { ModelSource as ModelSourceComponent, OnDocument } from "./model-source.tsx";
import { EditorSkeleton, ModelSkeleton, ProblemState } from "./states.tsx";
import { CodeModel } from "./code-model.tsx";
import { ModelLayout } from "./model-layout.tsx";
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

/** The properties of {@link Source}. */
interface SourceProps {
  readonly model: ModelDefinition;
  /** The edited document a link carries, opened in place of the template; undefined opens the template. */
  readonly initial: MotesDocument | undefined;
  /** Called with each new document an edit of a block model makes. */
  readonly onDocument: OnDocument;
}

/**
 * The model's source, as blocks or as code.
 * @param props - The model.
 * @returns The source.
 */
function Source(props: SourceProps): ReactElement {
  const [ModelSource, setModelSource] = useState(lazySource);

  return (
    <Contained
      name="The editor"
      onRetry={() => {
        setModelSource(lazySource);
      }}
    >
      <Suspense fallback={<EditorSkeleton />}>
        <ModelSource initial={props.initial} model={props.model} onDocument={props.onDocument} />
      </Suspense>
    </Contained>
  );
}

/** A block model's document once edited: the program the stage runs, and the document the link carries while it means something other than the template. */
interface Edit {
  readonly printed: PrintedModel;
  readonly linked: MotesDocument | undefined;
}

/**
 * The edit a document makes.
 * @param document - The document.
 * @param edited - Whether it means something other than the model's template.
 * @returns The edit.
 */
function editOf(document: MotesDocument, edited: boolean): Edit {
  return { linked: edited ? document : undefined, printed: printedModel(document) };
}

/**
 * Opens a route to a model and lays it out across the workbench (`ModelLayout`): the world on the stage in the main area, the parameters, layers and inspector in the side panel's model view, the plots and run table in the bottom panel, and the source where the user docks it. A link that carries a model written as code opens it as code alone (`CodeModel`). Everything stays mounted, so moving a pane never stops the simulation or loses an edit.
 * @param props - The route.
 * @returns The page.
 */
export function ModelPage(props: ModelPageProps): ReactElement {
  const { route } = props;
  const [opened, setOpened] = useState<Opened>();
  const layout = useLayout();
  const [, choosePanes] = usePaneChoice();
  const chooseLinkPanes = useEffectEvent((letters: string) => {
    choosePanes(panesOfLetters(letters));
  });
  // An edit of a block model's document runs on the stage as the program it prints, from then on, and an edit that changes what the template means rides in the link.
  const [edit, setEdit] = useState<Edit>();

  useEffect(() => {
    let current = true;
    void openRoute(route).then((result) => {
      if (current) {
        // A link that names the editor's views opens with them chosen, before the editor is drawn.
        const letters = result.kind === "open" ? result.state.view.panes : undefined;
        if (letters !== undefined) {
          chooseLinkPanes(letters);
        }
        // A link that carries an edited document runs it from the first build, so the stage never shows the template's world first.
        const document = result.kind === "open" ? result.document : undefined;
        setEdit(document === undefined ? undefined : editOf(document, true));
        setOpened(result);
      }
    });

    return () => {
      current = false;
    };
  }, [route]);

  // Opening a model from the list of models turns the side panel to the model's own view, where its parameters are; a panel set to another view or collapsed is left as it is.
  const revealModel = useEffectEvent(() => {
    if (layout.side === "models") {
      layout.showSide("model");
    }
  });

  useEffect(() => {
    if (opened === undefined) {
      return undefined;
    }
    if (opened.kind === "problem") {
      log("problem", `${opened.title}: ${opened.message}`);

      return undefined;
    }
    if (opened.kind === "code") {
      // A model written as code names itself only once its code has run, which its page records.
      log("info", "Opened a model from the code its link holds.");

      return undefined;
    }
    setOpenModel({ engine: opened.state.engine, id: opened.model.id, title: opened.model.title });
    log("info", `Opened ${opened.model.title}.`);
    revealModel();

    return () => {
      setOpenModel(undefined);
    };
  }, [opened]);

  if (opened === undefined) {
    return <ModelSkeleton />;
  }
  if (opened.kind === "problem") {
    return <ProblemState message={opened.message} title={opened.title} />;
  }
  if (opened.kind === "code") {
    return <CodeModel language={opened.language} source={opened.source} state={opened.state} />;
  }
  const { model, state } = opened;

  return (
    <ModelLayout
      source={
        <Source
          initial={opened.document}
          model={model}
          onDocument={(document, edited) => {
            setEdit(editOf(document, edited));
          }}
        />
      }
      stage={
        <Viewer document={edit?.linked} initial={state} model={model} printed={edit?.printed} />
      }
    />
  );
}
