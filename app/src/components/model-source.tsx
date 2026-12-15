import type { SourceDiagnostic } from "@mearman/motes/blocks";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { fnv1a64 } from "@mearman/motes/web";
import { checkDocument } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { DocumentEditor } from "../document-editor/document-editor.tsx";
import { ProgramEditor } from "../document-editor/program-editor.tsx";
import { Button, Group, NumberInput, Skeleton, Stack, Text, VisuallyHidden } from "@mantine/core";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconPlayerStop from "@tabler/icons-react/icons/IconPlayerStop";
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode, SyntheticEvent } from "react";
import { runPythonModel } from "../runtime/python-client.ts";
import { togglePlaying } from "../workbench/commands.tsx";
import { useLayout } from "../workbench/layout.tsx";
import { BOTTOM_BLOCKS_HEIGHT } from "../workbench/sizes.ts";
import { useWorkbenchStatus } from "../workbench/status-store.ts";
import {
  compactHidden,
  pythonPanel,
  sourceHeader,
  sourcePanel,
  sourceRunButton,
} from "./model-source.css.ts";

const DEFAULT_SEED = 1;
const DEFAULT_TICKS = 50;
const ICON = 14;
/** The height the editor is drawn at while its source loads, in pixels, so the panel does not jump when it arrives. */
const EDITOR_PLACEHOLDER_PX = 420;
/**
 * A whole number typed into a field, or undefined while the field holds no number.
 * @param value - What the field gives: a number, or the text it holds.
 * @returns The number.
 */
function wholeNumber(value: number | string): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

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
function SourceHeader(props: SourceHeaderProps): ReactElement {
  const { children } = props;
  const { run: simulation } = useWorkbenchStatus();
  const running = simulation?.playing === true;

  return (
    <Group className={sourceHeader} gap="xs" justify="space-between" wrap="nowrap">
      <Button
        className={sourceRunButton}
        color={running ? "red" : "moss"}
        leftSection={
          running ? (
            <IconPlayerStop aria-hidden size={ICON} />
          ) : (
            <IconPlayerPlay aria-hidden size={ICON} />
          )
        }
        aria-label={running ? "Stop" : "Run"}
        onClick={togglePlaying}
        size="compact-sm"
        variant={running ? "light" : "filled"}
      >
        <span className={compactHidden}>{running ? "Stop" : "Run"}</span>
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
}

/**
 * Runs a Python model in Pyodide on the motes engine for a number of ticks from a seed, giving the world's tick and the digest of its snapshot, which equal the registered model's for the same seed; an exception it raises is reported with its line.
 * @param props - The source, and where an exception's line goes.
 * @returns The form.
 */
function PythonRunForm(props: PythonRunFormProps): ReactElement {
  const { onDiagnostics, source } = props;
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [ticks, setTicks] = useState(DEFAULT_TICKS);
  const [run, setRun] = useState<RunState>({ kind: "idle" });
  const runModel = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (source === undefined) {
      return;
    }
    setRun({ kind: "running" });
    void runPythonModel({ seed, source, ticks }).then((result) => {
      if (result.type === "ran") {
        onDiagnostics?.([]);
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
      <Group align="end" gap="xs">
        <NumberInput
          allowDecimal={false}
          label="Seed"
          min={0}
          onChange={(value) => {
            const next = wholeNumber(value);
            if (next !== undefined) {
              setSeed(next);
            }
          }}
          size="xs"
          value={seed}
          w={110}
        />
        <NumberInput
          allowDecimal={false}
          label="Ticks"
          min={0}
          onChange={(value) => {
            const next = wholeNumber(value);
            if (next !== undefined) {
              setTicks(next);
            }
          }}
          size="xs"
          value={ticks}
          w={90}
        />
        <Button
          disabled={run.kind === "running" || source === undefined}
          leftSection={<IconPlayerPlay aria-hidden size={ICON} />}
          loading={run.kind === "running"}
          size="xs"
          type="submit"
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

/** The documents of the models with a block form, by file name, each loaded on first use. */
const DOCUMENTS = import.meta.glob<unknown>("../../../src/models/documents/*.json", {
  import: "default",
});
/** The TypeScript and Python programs in `src/models/programs`, by file name, each loaded as text on first use: the source of a model that has no document. */
const TYPESCRIPT_PROGRAMS = import.meta.glob<string>("../../../src/models/programs/*.ts.txt", {
  import: "default",
  query: "?raw",
});
const PYTHON_PROGRAMS = import.meta.glob<string>("../../../src/models/programs/*.py.txt", {
  import: "default",
  query: "?raw",
});

/** What loading a model's document gives: nothing yet, a valid document, or why it is not one. */
type DocumentLoad =
  | { readonly kind: "loaded"; readonly document: MotesDocument }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "loading" };

/** The props of {@link ModelSource}. */
interface ModelSourceProps {
  readonly model: ModelDefinition;
  /** Called with each new document an edit of the model makes, which the stage runs. */
  readonly onDocument?: ((document: MotesDocument) => void) | undefined;
}

/** The props of {@link BlockModelSource}. */
interface BlockModelSourceProps {
  /** The model's document. */
  readonly document: MotesDocument;
  /** Called with each new document an edit makes, which the stage runs. */
  readonly onDocument?: ((document: MotesDocument) => void) | undefined;
}

/**
 * The block form of a model in the editor of its three views, under the source panel's header.
 * @param props - The document.
 * @returns The section.
 */
function BlockModelSource(props: BlockModelSourceProps): ReactElement {
  const layout = useLayout();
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
        {...(props.onDocument === undefined ? {} : { onDocument: props.onDocument })}
        {...(enlarge === undefined ? {} : { onEnlarge: enlarge })}
        pythonTools={(text) => <PythonRunForm source={text} />}
        renderBar={(control) => <SourceHeader>{control}</SourceHeader>}
      />
    </Stack>
  );
}

/** The props of {@link ProgramModelSource}. */
interface ProgramModelSourceProps {
  readonly model: ModelDefinition;
  readonly typescript: string;
  readonly python: string;
}

/**
 * The source of a model the block dialect cannot express yet, in the same three views: the Blocks view says the model is code only and why, and the TypeScript and Python are the program that builds the model's world, which the Run form runs in Pyodide.
 * @param props - The model and its two programs.
 * @returns The section.
 */
function ProgramModelSource(props: ProgramModelSourceProps): ReactElement {
  const { model, python, typescript } = props;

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
      <ProgramEditor
        codeOnly={
          <>
            {model.title} is code only: the block dialect has no tiers, so a model of three coupled
            worlds (the star system, the topopolis and the interior cylinder) cannot be shown as
            blocks yet. It also uses topopolis and orbital spaces, sparse generated kinds, active
            scope with focus regions and light-delay signals. The TypeScript and Python views are
            the program that builds the model&apos;s world, bit for bit the registered model, and
            the Run form runs the Python.
          </>
        }
        python={python}
        pythonTools={(text) => <PythonRunForm source={text} />}
        renderBar={(control) => <SourceHeader>{control}</SourceHeader>}
        typescript={typescript}
      />
    </Stack>
  );
}

/** The props of {@link ProgramSource}. */
interface ProgramSourceProps {
  readonly model: ModelDefinition;
}

/** What loading the programs of a model gives: nothing yet, or both. */
type ProgramLoad =
  | { readonly kind: "loaded"; readonly typescript: string; readonly python: string }
  | { readonly kind: "loading" };

/**
 * The source of a model that has no document: the programs in `src/models/programs`, named by the model's id.
 * @param props - The model.
 * @returns The section.
 * @throws Error when the model has neither a document nor programs, which the error boundary shows.
 */
function ProgramSource(props: ProgramSourceProps): ReactElement {
  const { model } = props;
  const typescript = TYPESCRIPT_PROGRAMS[`../../../src/models/programs/${model.id}.ts.txt`];
  const python = PYTHON_PROGRAMS[`../../../src/models/programs/${model.id}.py.txt`];
  const [loaded, setLoaded] = useState<ProgramLoad>({ kind: "loading" });
  useEffect(() => {
    if (typescript === undefined || python === undefined) {
      return undefined;
    }
    let live = true;
    void Promise.all([typescript(), python()]).then(([typescriptText, pythonText]) => {
      if (live) {
        setLoaded({ kind: "loaded", python: pythonText, typescript: typescriptText });
      }
    });

    return () => {
      live = false;
    };
  }, [typescript, python]);
  if (typescript === undefined || python === undefined) {
    throw new Error(`the model ${model.id} has neither a template document nor programs`);
  }
  if (loaded.kind === "loading") {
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
          <VisuallyHidden>Loading the source.</VisuallyHidden>
          <Skeleton h={EDITOR_PLACEHOLDER_PX} radius="md" />
        </div>
      </Stack>
    );
  }

  return <ProgramModelSource model={model} python={loaded.python} typescript={loaded.typescript} />;
}

/**
 * The source of a model: its template document opened in the editor of blocks, TypeScript and Python, or, for a model the block dialect cannot express, its TypeScript and Python programs with the blocks view saying it is code only. Every registered model has one or the other.
 * @param props - The model.
 * @returns The section.
 * @throws Error when the model has no source or its document is not valid, which the error boundary shows.
 */
export function ModelSource(props: ModelSourceProps): ReactElement {
  const { model } = props;
  const load = DOCUMENTS[`../../../src/models/documents/${model.id}.json`];
  const [loaded, setLoaded] = useState<DocumentLoad>({ kind: "loading" });
  useEffect(() => {
    if (load === undefined) {
      return undefined;
    }
    let live = true;
    void load().then((raw) => {
      const result = checkDocument(raw);
      if (live) {
        setLoaded(
          result.ok
            ? { document: result.document, kind: "loaded" }
            : { kind: "failed", message: JSON.stringify(result.diagnostics) },
        );
      }
    });

    return () => {
      live = false;
    };
  }, [load]);
  if (load === undefined) {
    return <ProgramSource model={model} />;
  }
  if (loaded.kind === "failed") {
    throw new Error(`the template document of ${model.id} is not valid: ${loaded.message}`);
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
          <VisuallyHidden>Loading the source.</VisuallyHidden>
          <Skeleton h={EDITOR_PLACEHOLDER_PX} radius="md" />
        </div>
      </Stack>
    );
  }

  return <BlockModelSource document={loaded.document} onDocument={props.onDocument} />;
}
