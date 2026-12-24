import { Alert, Button, Loader, Stack, Text, Title } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { deflateCodec, encodeState } from "@mearman/motes/web";
import type { ModelReference, ViewerState } from "@mearman/motes/web";
import type { ModelDefinition } from "@mearman/motes-wasm";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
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
import { NARROW_QUERY, useLayout } from "../workbench/layout.tsx";
import { focusPage } from "../workbench/page-focus.ts";
import { InSlot, RUN_SLOT } from "../workbench/slots.tsx";
import { setOpenModel } from "../workbench/status-store.ts";
import type { CodeModelSource as CodeModelSourceComponent } from "./code-model-source.tsx";
import { Contained } from "./error-boundary.tsx";
import { ModelLayout } from "./model-layout.tsx";
import { centred, failureText } from "./pages.css.ts";
import { stageHeader } from "./stage.css.ts";
import { BUILDING, EditorSkeleton } from "./states.tsx";
import { Viewer } from "./viewer.tsx";

/** How long the code must be still before an edit is run again or written into the address, as the viewer waits before it rewrites the address. */
const SETTLE_MS = 300;
/** The size of an icon beside the stage's messages, in pixels. */
const ICON = 18;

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

/** How the stage starts a model written as code. */
interface CodeStart {
  /** What is being waited for while the code is loaded and its world built, or undefined while it is not. */
  readonly waiting: string | undefined;
  /** Why the last start gave no world, or undefined. */
  readonly failure: string | undefined;
  /** Whether the failure is announced from here; it is not while the source panel announces the same one. */
  readonly announces: boolean;
  /** Starts the code, again after a failure. */
  readonly onRun: () => void;
}

/** The properties of {@link CodeStage}. */
interface CodeStageProps {
  readonly title: string;
  /** What runs the model and when, in place of the world. */
  readonly message: string;
  /** Why the panels drawn from a world are empty, in each of them. */
  readonly panels: string;
  /** The button that starts the code, or undefined for code the stage cannot run. */
  readonly start: CodeStart | undefined;
}

/**
 * What the main area shows of a model written as code while the stage holds no world of it: its name, what runs it and when, the button that starts it, and in each panel drawn from a world why it is empty.
 * @param props - The name, the messages and the start.
 * @returns The stand-in.
 */
function CodeStage(props: CodeStageProps): ReactElement {
  const { start } = props;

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
        <Stack align="center" gap="md" maw="36rem" w="100%">
          <Text size="sm">{props.message}</Text>
          {start?.failure === undefined ? undefined : (
            <Alert
              color="red"
              icon={<IconAlertTriangle aria-hidden size={ICON} />}
              role={start.announces ? "alert" : "group"}
              title="The code did not run"
              variant="light"
              w="100%"
            >
              <Text className={failureText} ff="monospace" size="xs">
                {start.failure}
              </Text>
            </Alert>
          )}
          {start === undefined ? undefined : (
            <>
              {/* Marked as unavailable while the code starts and not disabled, which would take the focus from it and leave a keyboard user nowhere when the start fails. */}
              <Button
                aria-disabled={start.waiting !== undefined}
                color="moss"
                leftSection={
                  start.waiting === undefined ? (
                    <IconPlayerPlay aria-hidden size={ICON} />
                  ) : (
                    <Loader color="currentColor" size={ICON} />
                  )
                }
                onClick={start.waiting === undefined ? start.onRun : undefined}
                size="md"
              >
                {start.failure === undefined ? "Run the code" : "Run the code again"}
              </Button>
              <Text c="dimmed" role="status" size="sm">
                {start.waiting === undefined ? undefined : `${start.waiting}.`}
              </Text>
            </>
          )}
        </Stack>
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
      "This code makes its own world with the engine, which gives the stage no layers or metrics to draw. A model written with the model API (@mearman/motes-wasm/model) runs here.",
    panels: "Nothing to show: the stage runs models written with the model API.",
  },
  python: {
    message:
      "This code makes its own world with the engine, which gives the stage no layers or metrics to draw. Run in Python, under the code, runs it and gives its tick and digest. A model written with the model API (motes.model) runs here.",
    panels: "Nothing to show: the stage runs models written with the model API.",
  },
  stage: {
    message:
      "This model's code came with the link, so it runs only when you say so. The code cannot read what this site has saved or use the network.",
    panels: "Nothing to show until the code has run.",
  },
} as const;

/**
 * A model written as code outside the block dialect, opened from the link that carries it: its code alone in the source panel, editable, and run on the engine the document models run on. Code written with the model API of either language runs on the stage once the user starts it, from the stage or the source panel, never before, since the code came from the link; Python that builds a `World` with the engine alone runs from the source panel. The address carries the code as it is edited, with the seed and the tick, so it reopens the same world.
 * @param props - The language, the code and the link's state.
 * @returns The page.
 */
export function CodeModel(props: CodeModelProps): ReactElement {
  const { language, onDialect, state } = props;
  const name = LANGUAGE_NAMES[language];
  const [text, setText] = useState(props.source);
  const settled = useDebounced(text, SETTLE_MS);
  const [CodeModelSource, setCodeModelSource] = useState(lazyCodeSource);
  // On the stage: how many times the code has been started, which starts it again after a failure; the world's program from the code that last built; and the code and the start last tried with why it did not build.
  const [starts, setStarts] = useState(0);
  const [built, setBuilt] = useState<Built>();
  const [attempt, setAttempt] = useState<{
    readonly source: string;
    readonly failure: string | undefined;
    readonly start: number;
  }>();
  const running = starts > 0;
  const building = running && (attempt?.source !== settled || attempt.start !== starts);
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
        start: starts,
      });
    });

    return () => {
      live = false;
    };
  }, [language, python, running, settled, starts]);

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

  // The stage's button goes once the world is there, and with it the focus it held, so the page takes it.
  const startedOnStage = useRef(false);
  useEffect(() => {
    if (onStage && startedOnStage.current && document.activeElement === document.body) {
      focusPage();
    }
  }, [onStage]);

  const layout = useLayout();
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const run = (): void => {
    approveCode(text);
    setStarts(starts + 1);
  };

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
                      onRun: run,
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
          <CodeStage
            message={standIn.message}
            panels={standIn.panels}
            start={
              runnable
                ? {
                    // The source panel announces the failure where it is on screen beside the stage; a narrow screen shows one of the two at a time.
                    announces: narrow || !layout.shown.has("source"),
                    failure: building ? undefined : failure,
                    onRun: () => {
                      startedOnStage.current = true;
                      run();
                    },
                    waiting: building ? BUILDING[language] : undefined,
                  }
                : undefined
            }
            title={title}
          />
        )
      }
    />
  );
}
