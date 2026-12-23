import { Text, Title } from "@mantine/core";
import { deflateCodec, encodeState } from "@mearman/motes/web";
import type { ModelReference, ViewerState } from "@mearman/motes/web";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { lazy, Suspense, useEffect, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import type { CodeLanguage } from "../document-editor/controller.ts";
import { replaceAddress } from "../hooks/replace-address.ts";
import { useDebounced } from "../hooks/use-debounced.ts";
import { runHash } from "../route.ts";
import { approveCode } from "../runtime/run-approval.ts";
import { LANGUAGE_NAMES, runsOnStage } from "../runtime/code-language.ts";
import { describeInWorker } from "../runtime/describe-client.ts";
import { templates } from "../templates.ts";
import { codeModel } from "../runtime/printed.ts";
import { createPythonClient } from "../runtime/python-client.ts";
import type { PrintedModel } from "../runtime/printed.ts";
import { InSlot, RUN_SLOT } from "../workbench/slots.tsx";
import { setOpenModel } from "../workbench/status-store.ts";
import type { CodeModelSource as CodeModelSourceComponent } from "./code-model-source.tsx";
import { Contained } from "./error-boundary.tsx";
import { ModelLayout } from "./model-layout.tsx";
import { centred } from "./pages.css.ts";
import { stageHeader } from "./stage.css.ts";
import { EditorSkeleton } from "./states.tsx";
import { Viewer } from "./viewer.tsx";

/** How long the code must be still before an edit is run again or written into the address, as the viewer waits before it rewrites the address. */
const SETTLE_MS = 300;

/**
 * The source of a model written as code, loaded apart from the page as the block editor is: it brings the code view and the dialect's parser. React keeps a failed load, so trying again needs a new component.
 * @returns The lazily loaded component.
 */
function lazyCodeSource(): LazyExoticComponent<typeof CodeModelSourceComponent> {
  return lazy(async () => {
    const module = await import("./code-model-source.tsx");

    return { default: module.CodeModelSource };
  });
}

/** A model's code as the stage runs it: the definition the code gives and the program built from it. */
interface Built {
  readonly definition: ModelDefinition;
  /** The code as the address carries it. */
  readonly link: ModelReference;
  readonly printed: PrintedModel;
}

/** The properties of {@link CodeModel}. */
interface CodeModelProps {
  readonly language: CodeLanguage;
  /** Called with the code to show it as its three views, once an edit has brought it into the block dialect. */
  readonly onDialect: (text: string) => void;
  /** The code the link carries. */
  readonly source: string;
  /** The link's state: the seed, the tick, the values and the view. */
  readonly state: ViewerState;
}

/** The panels the stage fills from a world, which a model written as code fills only once its world is on the stage. */
const WORLD_PANELS = ["parameters", "layers", "inspector", "plots", "table"] as const;

/** The properties of {@link CodeStage}. */
interface CodeStageProps {
  readonly title: string;
  /** What runs the model and when, in place of the world. */
  readonly message: string;
  /** Why the panels drawn from a world are empty, in each of them. */
  readonly panels: string;
}

/**
 * What the main area shows of a model written as code while the stage holds no world of it: its name, what runs it and when, and in each panel drawn from a world why it is empty.
 * @param props - The name and the messages.
 * @returns The stand-in.
 */
function CodeStage(props: CodeStageProps): ReactElement {
  return (
    <>
      <InSlot name={RUN_SLOT}>
        <header className={stageHeader}>
          <Title order={1} size="h4">
            {props.title}
          </Title>
        </header>
      </InSlot>
      <div className={centred}>
        <Text maw="36rem" size="sm">
          {props.message}
        </Text>
      </div>
      {WORLD_PANELS.map((panel) => (
        <InSlot key={panel} name={panel}>
          <Text c="dimmed" p="sm" size="sm">
            {props.panels}
          </Text>
        </InSlot>
      ))}
    </>
  );
}

/** What the page says of a model written as code while the stage holds no world of it: in place of the world, and in the panels drawn from one. */
const STAND_INS = {
  engine: {
    message:
      "This code builds its world with the engine's createWorld, which gives the stage no layers or metrics to draw; a model written with the model API (@mearman/motes-wasm/model) runs here.",
    panels: "Nothing to show: the stage runs models written with the model API.",
  },
  python: {
    message:
      "This code builds its world with the engine's World, which gives the stage no layers or metrics to draw. Run in Python in the source panel gives its tick and digest; a model written with the model API (motes.model) runs here.",
    panels: "Nothing to show: the stage runs models written with the model API.",
  },
  stage: {
    message:
      "This model's code came with the link. Run in the source panel builds its world here, on the engine the stage runs every model on, in a worker given none of this site's storage and none of the browser's network calls; Python runs there in Pyodide.",
    panels: "Nothing to show until Run in the source panel has built the world from the code.",
  },
} as const;

/**
 * A model written as code outside the block dialect, opened from the link that carries it: its code alone in the source panel, editable, and run on the engine the document models run on. Code written with the model API of either language runs on the stage once Run is pressed, never before, since the code came from the link; Python that builds a `World` with the engine alone runs from the source panel. The address carries the code as it is edited, with the seed and the tick, so it reopens the same world.
 * @param props - The language, the code and the link's state.
 * @returns The page.
 */
export function CodeModel(props: CodeModelProps): ReactElement {
  const { language, onDialect, state } = props;
  const name = LANGUAGE_NAMES[language];
  const [text, setText] = useState(props.source);
  const settled = useDebounced(text, SETTLE_MS);
  const [CodeModelSource, setCodeModelSource] = useState(lazyCodeSource);
  // On the stage: whether Run has been pressed, the world's program from the code that last built, and the code last tried with why it did not build.
  const [running, setRunning] = useState(false);
  const [built, setBuilt] = useState<Built>();
  const [attempt, setAttempt] = useState<{
    readonly source: string;
    readonly failure: string | undefined;
  }>();
  const building = running && attempt?.source !== settled;
  const failure = attempt?.failure;
  // Python off the stage: the seed and the ticks of the run the address records, the link's until the first run, and a Pyodide of the page's own, so the link's code shares no Python state with the editor's models; it also reads the definition of a model the stage runs.
  const [ran, setRan] = useState({ seed: state.seed, ticks: state.tick });
  const [python] = useState(createPythonClient);
  useEffect(() => python.stop, [python]);
  const runnable = runsOnStage(text);

  useEffect(() => {
    if (!running) {
      return undefined;
    }
    let live = true;
    const describe = language === "python" ? python.describe : describeInWorker;
    void describe(settled).then((result) => {
      if (!live) {
        return;
      }
      // A failed edit leaves the world the code last built on the stage.
      if (result.type === "described") {
        setBuilt({
          definition: result.definition,
          link: { kind: "source", source: settled },
          printed: codeModel(language, settled, result.definition),
        });
      }
      setAttempt({
        failure: result.type === "failed" ? result.message : undefined,
        source: settled,
      });
    });

    return () => {
      live = false;
    };
  }, [language, python, running, settled]);

  const title = built?.definition.title ?? `Model written in ${name}`;
  useEffect(() => {
    setOpenModel({ engine: state.engine, id: undefined, title });

    return () => {
      setOpenModel(undefined);
    };
  }, [state.engine, title]);

  // Once the stage holds the world, the viewer writes the address; until then the page does, so an edit and a Python run are in the link.
  const onStage = built !== undefined;
  useEffect(() => {
    if (onStage) {
      return;
    }
    const next: ViewerState = {
      ...state,
      model: { kind: "source", source: settled },
      seed: ran.seed,
      tick: ran.ticks,
    };
    void replaceAddress(async () => runHash(await encodeState(next, deflateCodec, templates)));
  }, [onStage, ran, settled, state]);

  let standIn: (typeof STAND_INS)[keyof typeof STAND_INS] = STAND_INS.stage;
  if (!runnable) {
    standIn = language === "python" ? STAND_INS.python : STAND_INS.engine;
  }

  return (
    <ModelLayout
      source={
        <Contained
          name="The code"
          onRetry={() => {
            setCodeModelSource(lazyCodeSource);
          }}
        >
          <Suspense fallback={<EditorSkeleton />}>
            <CodeModelSource
              language={language}
              onDialect={onDialect}
              onEdit={setText}
              python={
                language === "python" && !runnable && !onStage
                  ? {
                      initial: ran,
                      onRan: (seed, ticks) => {
                        setRan({ seed, ticks });
                      },
                      run: python.run,
                    }
                  : undefined
              }
              stage={
                runnable || onStage
                  ? {
                      building,
                      built: onStage,
                      failure,
                      onRun: () => {
                        approveCode(text);
                        setRunning(true);
                      },
                    }
                  : undefined
              }
              text={text}
            />
          </Suspense>
        </Contained>
      }
      stage={
        built !== undefined ? (
          <Viewer
            initial={state}
            link={built.link}
            model={built.definition}
            printed={built.printed}
          />
        ) : (
          <CodeStage message={standIn.message} panels={standIn.panels} title={title} />
        )
      }
    />
  );
}
