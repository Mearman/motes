import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { usePaneChoice } from "../document-editor/pane-choice.ts";
import { panesOfLetters } from "../document-editor/panes.ts";
import { creditedCopy } from "../my-models/copies.ts";
import { myModels } from "../my-models/my-models.ts";
import { openMyModel } from "../my-models/open-my-model.ts";
import { openRoute, openTyped } from "../open.ts";
import { awaitedHeading } from "../page-heading.ts";
import { headlineOf, printedModel } from "../runtime/printed.ts";
import type { PrintedModel } from "../runtime/printed.ts";
import type { MotesDocument } from "@mearman/motes/document";
import type { ModelReference, ViewerState } from "@mearman/motes/web";
import type { ModelRoute, Opened } from "../open.ts";
import { templateLoader } from "../templates.ts";
import { useLayout } from "../workbench/layout.tsx";
import { announce, log } from "../workbench/output-log.ts";
import { setOpenModel } from "../workbench/status-store.ts";
import { Contained } from "./error-boundary.tsx";
import type { ModelSource as ModelSourceComponent, OnDocument } from "./model-source.tsx";
import { EditorSkeleton, ModelSkeleton, ProblemState } from "./states.tsx";
import { CodeModel } from "./code-model.tsx";
import { DocumentModel } from "./document-model.tsx";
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
  /** A route that names a model, holds a stored state or begins a new model. */
  readonly route: ModelRoute;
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

/** A library model as the page shows it: the model as the link carries it, and once its document is edited the program the stage runs. */
interface Shown {
  readonly link: ModelReference;
  readonly printed: PrintedModel | undefined;
}

/**
 * What the page shows of a library model once its document is edited.
 * @param id - The model's id.
 * @param document - The document.
 * @param edited - Whether it means something other than the model's template, so the link must carry it.
 * @returns The program and the link.
 */
function editOf(id: string, document: MotesDocument, edited: boolean): Shown {
  return {
    link: edited ? { document, id, kind: "document" } : { id, kind: "id" },
    printed: printedModel(document),
  };
}

/**
 * What the page shows of a library model as it opens. A link that carries an edited document runs it from the first build, so the stage never shows the template's world first.
 * @param opened - The opened model.
 * @returns The program, if the link carries a document, and the link.
 */
function openingOf(opened: Extract<Opened, { kind: "open" }>): Shown {
  const { id } = opened.model;

  return opened.document === undefined
    ? { link: { id, kind: "id" }, printed: undefined }
    : editOf(id, opened.document, true);
}

/**
 * Keeps a credited copy of a library model in My models and opens it at the state shown, saying so.
 * @param document - The model's document as the page shows it, or its template on the way.
 * @param model - The library model.
 * @param state - The state shown.
 */
async function openCopy(
  document: MotesDocument | Promise<MotesDocument>,
  model: ModelDefinition,
  state: ViewerState,
): Promise<void> {
  if (await openMyModel(myModels, creditedCopy(await document, model), state)) {
    announce("success", "Copied to My models, which keeps every edit of the copy.");
  }
}

/** The properties of {@link LibraryModel}. */
interface LibraryModelProps {
  readonly opened: Extract<Opened, { kind: "open" }>;
}

/**
 * A model of the library: the registry's model on the stage and its template document in the source panel. An edit of the document runs on the stage as the program it prints, from then on, and an edit that changes what the template means rides in the link.
 * @param props - The opened model.
 * @returns The page.
 */
function LibraryModel(props: LibraryModelProps): ReactElement {
  const { opened } = props;
  const { model } = opened;
  const [shown, setShown] = useState(() => openingOf(opened));
  const load = useMemo(() => templateLoader(model.id), [model.id]);

  return (
    <ModelLayout
      source={
        <Source
          initial={opened.document}
          model={model}
          onDocument={(document, edited) => {
            setShown(editOf(model.id, document, edited));
          }}
        />
      }
      stage={
        <Viewer
          initial={opened.state}
          keep={
            load === undefined
              ? undefined
              : {
                  label: "Copy to My models",
                  onKeep: (state) => {
                    void openCopy(
                      shown.link.kind === "document" ? shown.link.document : load(),
                      model,
                      state,
                    );
                  },
                }
          }
          link={shown.link}
          model={model}
          printed={shown.printed}
        />
      }
    />
  );
}

/**
 * Opens a route to a model and lays it out across the workbench (`ModelLayout`): the world on the stage in the main area, the parameters, layers and inspector in the side panel's model view, the plots and run table in the bottom panel, and the source where the user docks it. A link that carries a model of the user's own opens it as its three views when it is a document or code of the block dialect (`DocumentModel`), and as code alone when it is code outside the dialect (`CodeModel`). Everything stays mounted, so moving a pane never stops the simulation or loses an edit.
 * @param props - The route.
 * @returns The page.
 */
export function ModelPage(props: ModelPageProps): ReactElement {
  const { route } = props;
  const [opened, setOpened] = useState<Opened>();
  const layout = useLayout();
  const [, choosePanes] = usePaneChoice();
  const show = useEffectEvent((result: Opened) => {
    // A link that names the editor's views opens with them chosen, before the editor is drawn.
    const letters =
      result.kind === "open" || result.kind === "document" ? result.state.view.panes : undefined;
    if (letters !== undefined) {
      choosePanes(panesOfLetters(letters));
    }
    setOpened(result);
  });

  useEffect(() => {
    let current = true;
    void openRoute(route, myModels.find).then((result) => {
      if (current) {
        show(result);
      }
    });

    return () => {
      current = false;
    };
  }, [route]);

  // A blank model is made in its source, so the source is shown wherever it is docked.
  const revealSource = useEffectEvent(() => {
    if (!layout.shown.has("source")) {
      layout.show("source");
    }
  });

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
    if (opened.kind === "document") {
      // A model of the user's own is named by its document, which an edit may rename, so its page records it.
      if (opened.blank) {
        log("info", "Opened a blank model.");
        revealSource();
      } else {
        const from = opened.saved === undefined ? "its link" : "My models";
        log("info", `Opened ${headlineOf(opened.document).title} from ${from}.`);
      }
      revealModel();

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
    return <ModelSkeleton heading={awaitedHeading(route)} />;
  }
  if (opened.kind === "problem") {
    const { back, help, instead, message, title } = opened;

    return (
      <ProblemState back={back} help={help} instead={instead} message={message} title={title} />
    );
  }
  if (opened.kind === "code") {
    return (
      <CodeModel
        language={opened.language}
        onDialect={(text) => {
          // The address holds the seed, the tick, the values and the view the code runs at, whichever of the page and the stage keeps them.
          void openTyped(text, window.location.hash).then(setOpened);
        }}
        source={opened.source}
        state={opened.state}
      />
    );
  }
  if (opened.kind === "document") {
    return <DocumentModel opened={opened} />;
  }

  return <LibraryModel opened={opened} />;
}
