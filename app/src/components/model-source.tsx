import type { SourceDiagnostic } from "@mearman/motes/blocks";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { fnv1a64 } from "@mearman/motes/web";
import { documentHash } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type { TypedCode } from "../document-editor/controller.ts";
import { DocumentEditor } from "../document-editor/document-editor.tsx";
import { Button, Group, Skeleton, Stack, Text } from "@mantine/core";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconPlayerStop from "@tabler/icons-react/icons/IconPlayerStop";
import { useEffect, useMemo, useState } from "react";
import type { ReactElement, ReactNode, SyntheticEvent } from "react";
import { runPythonModel } from "../runtime/python-client.ts";
import { templateLoader } from "../templates.ts";
import type { PythonRunRequest, PythonRunResult } from "../runtime/python.ts";
import { togglePlaying } from "../workbench/commands.tsx";
import { useLayout } from "../workbench/layout.tsx";
import { BOTTOM_BLOCKS_HEIGHT } from "../workbench/sizes.ts";
import { useStageFailure, useWorkbenchStatus } from "../workbench/status-store.ts";
import { SEED_LIMITS } from "../number-entry.ts";
import { NumberEntryField } from "./number-entry-field.tsx";
import { pythonField, pythonPanel, sourceHeader, sourcePanel } from "./model-source.css.ts";
import { LoadingLabel } from "./states.tsx";

const DEFAULT_SEED = 1;
const DEFAULT_TICKS = 50;
const ICON = 14;
/** The width of the labels inside the Python run form's fields, in pixels. */
const SEED_LABEL_PX = 40;
const TICKS_LABEL_PX = 44;
/** The height the editor is drawn at while its source loads, in pixels, so the panel does not jump when it arrives. */
const EDITOR_PLACEHOLDER_PX = 420;
/** The tick counts the run form takes: whole numbers from 0, with no upper limit. */
const TICKS_LIMITS = { max: Number.POSITIVE_INFINITY, min: 0, whole: true } as const;

/** The state of a Python run: idle, running, the world it gave, or the exception it raised. */
type RunState =
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "idle" }
  | { readonly kind: "ran"; readonly tick: number; readonly digest: string }
  | { readonly kind: "running" };

/**
 * The diagnostic of a Python exception at the line of the model it points at.
 * @param source - The model's source.
 * @param line - The line, counted from 1.
 * @param message - The exception.
 * @returns The diagnostic spanning the line.
 */
function diagnosticAt(source: string, line: number, message: string): SourceDiagnostic {
  const lines = source.split("\n");
  const start = lines.slice(0, line - 1).reduce((offset, text) => offset + text.length + 1, 0);

  return {
    length: lines[line - 1]?.length ?? 0,
    message,
    severity: "error",
    start,
    syntactic: false,
  };
}

/** The props of {@link SourceHeader}. */
interface SourceHeaderProps {
  /** What the view of the source adds to the header, between the Run button and the dock menu. */
  readonly children?: ReactNode;
}

/**
 * The source panel's header: the Run button and what the view of the source adds. The dock the source is in names it and moves it.
 * @param props - What the view of the source adds to the header.
 * @returns The header.
 */
export function SourceHeader(props: SourceHeaderProps): ReactElement {
  const { children } = props;
  const { run: simulation } = useWorkbenchStatus();
  const running = simulation?.playing === true;

  return (
    // The header wraps: the Run button, the switcher of views and the prompt to enlarge the panel are each whole and share a row only while they fit, since in a row that cannot wrap they shrink, and cut their words, in a source panel narrower than the three of them.
    <Group className={sourceHeader} gap="xs" justify="space-between" wrap="wrap">
      <Button
        color={running ? "red" : "moss"}
        leftSection={
          running ? (
            <IconPlayerStop aria-hidden size={ICON} />
          ) : (
            <IconPlayerPlay aria-hidden size={ICON} />
          )
        }
        onClick={togglePlaying}
        size="compact-sm"
        variant={running ? "light" : "filled"}
      >
        {running ? "Stop" : "Run"}
      </Button>
      {children}
    </Group>
  );
}

/** The props of {@link PythonRunForm}. */
interface PythonRunFormProps {
  /** The Python model to run, or undefined while it loads. */
  readonly source: string | undefined;
  /** Called with the line of an exception the model raised, marked in its source, or with none after a run that ends. */
  readonly onDiagnostics?: (diagnostics: readonly SourceDiagnostic[]) => void;
  /** The seed and the ticks the form opens with, as a link that carries a Python model gives them; the defaults without it. */
  readonly initial?: { readonly seed: number; readonly ticks: number };
  /** Called with the seed and the ticks of each run that ends with a world, which a link that carries the model records. */
  readonly onRan?: (seed: number, ticks: number) => void;
  /** Runs the model: in the worker the editor's models share unless given, as a link's code is run in a worker of its own. */
  readonly run?: (request: PythonRunRequest) => Promise<PythonRunResult>;
}

/**
 * Runs a Python model in Pyodide on the motes engine for a number of ticks from a seed, giving the world's tick and the digest of its snapshot, which equal the registered model's for the same seed; an exception it raises is reported with its line.
 * @param props - The source, and where an exception's line goes.
 * @returns The form.
 */
export function PythonRunForm(props: PythonRunFormProps): ReactElement {
  const { initial, onDiagnostics, onRan, run: runIn = runPythonModel, source } = props;
  const [seed, setSeed] = useState(initial?.seed ?? DEFAULT_SEED);
  const [ticks, setTicks] = useState(initial?.ticks ?? DEFAULT_TICKS);
  const [run, setRun] = useState<RunState>({ kind: "idle" });
  const runModel = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (source === undefined) {
      return;
    }
    setRun({ kind: "running" });
    void runIn({ seed, source, ticks }).then((result) => {
      if (result.type === "ran") {
        onDiagnostics?.([]);
        onRan?.(seed, ticks);
        setRun({ digest: fnv1a64(result.snapshot), kind: "ran", tick: result.tick });
      } else {
        onDiagnostics?.(
          result.line === undefined ? [] : [diagnosticAt(source, result.line, result.message)],
        );
        setRun({ kind: "failed", message: result.message });
      }
    });
  };
  let outcome = "";
  if (run.kind === "running") {
    outcome = "Running in Python";
  } else if (run.kind === "ran") {
    outcome = `Tick ${String(run.tick)}, snapshot digest ${run.digest}`;
  } else if (run.kind === "failed") {
    outcome = run.message;
  }

  return (
    <form aria-label="Run in Python" className={pythonPanel} onSubmit={runModel}>
      <Group gap="xs" wrap="nowrap">
        <NumberEntryField
          aria-label="Seed"
          className={pythonField}
          leftSection={
            <Text c="dimmed" component="span" size="xs">
              Seed
            </Text>
          }
          leftSectionWidth={SEED_LABEL_PX}
          limits={SEED_LIMITS}
          onValue={setSeed}
          size="xs"
          subject="The seed"
          value={seed}
        />
        <NumberEntryField
          aria-label="Ticks"
          className={pythonField}
          leftSection={
            <Text c="dimmed" component="span" size="xs">
              Ticks
            </Text>
          }
          leftSectionWidth={TICKS_LABEL_PX}
          limits={TICKS_LIMITS}
          onValue={setTicks}
          size="xs"
          subject="The tick count"
          value={ticks}
        />
        <Button
          disabled={run.kind === "running" || source === undefined}
          leftSection={<IconPlayerPlay aria-hidden size={ICON} />}
          loading={run.kind === "running"}
          size="xs"
          type="submit"
          // Drawn lighter than the header's Run, which plays the model here, so the two runs are told apart at a glance.
          variant="light"
        >
          Run in Python
        </Button>
      </Group>
      <Text
        aria-label="Python run"
        c={run.kind === "failed" ? "red" : "dimmed"}
        component="output"
        display="block"
        ff="monospace"
        mt={4}
        size="xs"
      >
        {outcome}
      </Text>
    </form>
  );
}

/** What loading a model's document gives: nothing yet, a valid document, or why it is not one. */
type DocumentLoad =
  | { readonly kind: "loaded"; readonly document: MotesDocument }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "loading" };

/**
 * Called with each new document an edit of a model makes, which the stage runs.
 * @param document - The document.
 * @param edited - Whether it means something other than the model's template, comments included and block positions not, so a link must carry it.
 */
export type OnDocument = (document: MotesDocument, edited: boolean) => void;

/** The props of {@link ModelSource}. */
interface ModelSourceProps {
  readonly model: Pick<ModelDefinition, "id">;
  /** The document to open in place of the model's template, as a link to an edited model carries it; undefined opens the template. */
  readonly initial?: MotesDocument | undefined;
  /** Called with each new document an edit of the model makes. */
  readonly onDocument?: OnDocument | undefined;
}

/** The props of {@link DocumentSource}. */
interface DocumentSourceProps {
  /** The document the editor opens with. */
  readonly document: MotesDocument;
  /** The code the document was read from, which the view of its language opens with as written; undefined opens both code views as printed. */
  readonly typed?: TypedCode | undefined;
  /** Called with each new document an edit makes, which the stage runs. */
  readonly onDocument?: ((document: MotesDocument) => void) | undefined;
  /** Whether a source panel that opens too short for the blocks is enlarged for them at once, as for a blank model. */
  readonly opensForBlocks?: boolean;
}

/**
 * The block form of a model in the editor of its three views, under the source panel's header.
 * @param props - The document.
 * @returns The section.
 */
export function DocumentSource(props: DocumentSourceProps): ReactElement {
  const layout = useLayout();
  const failure = useStageFailure();
  // Only the bottom panel is short of height for the blocks: the other docks run the window's height.
  const enlarge =
    layout.placement.source === "bottom"
      ? (lacking: number): void => {
          // A panel dragged to its least is measured as having no height, so what it lacks is a lower bound: the height the source needs there is the one docking it opens at.
          layout.setBottomHeight(Math.max(BOTTOM_BLOCKS_HEIGHT, layout.bottomHeight + lacking));
        }
      : undefined;

  return (
    <Stack
      aria-label="Model source"
      data-source-ready={true}
      className={sourcePanel}
      component="section"
      flex={1}
      gap="xs"
      mih={0}
      p="xs"
    >
      <DocumentEditor
        document={props.document}
        failure={failure}
        typed={props.typed}
        opensForBlocks={props.opensForBlocks === true}
        {...(props.onDocument === undefined ? {} : { onDocument: props.onDocument })}
        {...(enlarge === undefined ? {} : { onEnlarge: enlarge })}
        pythonTools={(text) => <PythonRunForm source={text} />}
        renderBar={(control) => <SourceHeader>{control}</SourceHeader>}
      />
    </Stack>
  );
}

/**
 * The source of a model: its template document, or the edited document a link carries, opened in the editor of blocks, TypeScript and Python. Every registered model has a template, multi-tier or not.
 * @param props - The model, the document a link carries, and where edits go.
 * @returns The section.
 * @throws Error when the model has no template document or its document is not valid, which the error boundary shows.
 */
export function ModelSource(props: ModelSourceProps): ReactElement {
  const { initial, model, onDocument } = props;
  const load = useMemo(() => templateLoader(model.id), [model.id]);
  const [loaded, setLoaded] = useState<DocumentLoad>({ kind: "loading" });
  useEffect(() => {
    if (load === undefined) {
      return undefined;
    }
    let live = true;
    load().then(
      (document) => {
        if (live) {
          setLoaded({ document, kind: "loaded" });
        }
      },
      (error: unknown) => {
        if (live) {
          setLoaded({
            kind: "failed",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );

    return () => {
      live = false;
    };
  }, [load]);
  if (load === undefined) {
    throw new Error(`the model ${model.id} has no template document`);
  }
  if (loaded.kind === "failed") {
    throw new Error(loaded.message);
  }
  if (loaded.kind === "loading") {
    // The header is drawn while the document loads, so the panel holds its controls from the start, as a scrollable region must for keyboard users.
    return (
      <Stack
        aria-label="Model source"
        data-source-ready={false}
        className={sourcePanel}
        component="section"
        flex={1}
        gap="xs"
        mih={0}
        p="xs"
      >
        <SourceHeader />
        <div role="status">
          <LoadingLabel label="Loading the source" />
          <Skeleton h={EDITOR_PLACEHOLDER_PX} radius="md" />
        </div>
      </Stack>
    );
  }

  const templateHash = documentHash(loaded.document);

  return (
    <DocumentSource
      document={initial ?? loaded.document}
      onDocument={
        onDocument === undefined
          ? undefined
          : (document) => {
              onDocument(document, documentHash(document) !== templateHash);
            }
      }
    />
  );
}
