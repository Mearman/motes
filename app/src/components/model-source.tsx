import { typescriptLanguage } from "@mearman/motes/blocks";
import type { SourceDiagnostic } from "@mearman/motes/blocks";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { fnv1a64 } from "@mearman/motes/web";
import { checkDocument } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { DocumentEditor } from "../document-editor/document-editor.tsx";
import {
  ActionIcon,
  Button,
  Group,
  Menu,
  NumberInput,
  SegmentedControl,
  Skeleton,
  Stack,
  Text,
  Title,
  Tooltip,
  VisuallyHidden,
} from "@mantine/core";
import {
  IconCheck,
  IconLayoutBottombar,
  IconLayoutSidebarRight,
  IconLayoutNavbar,
  IconPlayerPlay,
  IconPlayerStop,
  IconRestore,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode, SyntheticEvent } from "react";
import { loadMotesModuleTypes } from "../editor/api-types.ts";
import { loadWorkerPalette } from "../editor/palette-worker.ts";
import { ModelEditor } from "../editor/editor.tsx";
import { loadLanguageAsset } from "../editor/language-assets.ts";
import { runPythonModel } from "../runtime/python-client.ts";
import { togglePlaying } from "../workbench/commands.tsx";
import { SOURCE_DOCKS, useLayout } from "../workbench/layout.tsx";
import type { SourceDock } from "../workbench/layout.tsx";
import { useWorkbenchStatus } from "../workbench/status-store.ts";
import { compactHidden, sourcePanel } from "./model-source.css.ts";

/** The TypeScript sources of the models written as examples on the engine package, by file name, each loaded as text on first use. A registered model without one shows no TypeScript source. */
const TYPESCRIPT_SOURCES = import.meta.glob<string>("../../../examples/typescript/*.ts", {
  import: "default",
  query: "?raw",
});
/** The Python sources of the models written as examples on the Python package, by file name. */
const PYTHON_SOURCES = import.meta.glob<string>("../../../examples/python/*.py", {
  import: "default",
  query: "?raw",
});
/** TypeScript's palette is built by its language service in a worker, since checking a program against the library declarations takes long enough to freeze the page; Python's reads stubs and is quick. */
const PALETTE_SERVICES = { [typescriptLanguage.id]: loadWorkerPalette };
const DEFAULT_SEED = 1;
const DEFAULT_TICKS = 50;
const ICON = 14;
/** The height the editor is drawn at while its source loads, in pixels, so the panel does not jump when it arrives. */
const EDITOR_PLACEHOLDER_PX = 420;
/** The names of the languages a model's source is shown in. */
const LANGUAGE_TITLES: Readonly<Record<SourceLanguage, string>> = {
  python: "Python",
  typescript: "TypeScript",
};

/** Each place the source docks, as the dock menu offers it. */
const DOCKS: Readonly<
  Record<SourceDock, { readonly label: string; readonly icon: typeof IconCheck }>
> = {
  bottom: { icon: IconLayoutBottombar, label: "In the bottom panel" },
  main: { icon: IconLayoutNavbar, label: "As a tab beside the world" },
  right: { icon: IconLayoutSidebarRight, label: "On the right of the world" },
};

function isSourceLanguage(value: string): value is SourceLanguage {
  return value === "python" || value === "typescript";
}

/**
 * A whole number typed into a field, or undefined while the field holds no number.
 * @param value - What the field gives: a number, or the text it holds.
 * @returns The number.
 */
function wholeNumber(value: number | string): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

/** A language a model's source is shown in. */
type SourceLanguage = "python" | "typescript";

interface SourceFile {
  readonly fileName: string;
  readonly load: () => Promise<string>;
}

/**
 * The source files of a model, by language: its TypeScript module and its Python module, each when the examples hold one.
 * @param model - The model.
 * @returns The files.
 */
function sourcesOf(model: ModelDefinition): ReadonlyMap<SourceLanguage, SourceFile> {
  const files = new Map<SourceLanguage, SourceFile>();
  const typescript = TYPESCRIPT_SOURCES[`../../../examples/typescript/${model.id}.ts`];
  if (typescript !== undefined) {
    files.set("typescript", { fileName: `${model.id}.ts`, load: typescript });
  }
  const module = model.id.replaceAll("-", "_");
  const python = PYTHON_SOURCES[`../../../examples/python/${module}.py`];
  if (python !== undefined) {
    files.set("python", { fileName: `${module}.py`, load: python });
  }

  return files;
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
 * The source panel's header: its title, the Run button, what the view of the source adds, and the menu that docks the source.
 * @param props - What the view of the source adds to the header.
 * @returns The header.
 */
function SourceHeader(props: SourceHeaderProps): ReactElement {
  const { children } = props;
  const layout = useLayout();
  const { run: simulation } = useWorkbenchStatus();
  const running = simulation?.playing === true;

  return (
    <Group gap="xs" justify="space-between" wrap="nowrap">
      <Group gap="xs" wrap="nowrap">
        <Title className={compactHidden} order={2} size="h5">
          Source
        </Title>
        <Button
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
      </Group>
      <Group gap="xs" wrap="nowrap">
        {children}
        <Menu position="bottom-end" shadow="md" withinPortal>
          <Menu.Target>
            <Tooltip label="Move the source">
              <ActionIcon
                aria-label="Dock the source"
                color="gray"
                flex="none"
                size="md"
                variant="default"
              >
                {(() => {
                  const Icon = DOCKS[layout.sourceDock].icon;

                  return <Icon aria-hidden size={ICON + 2} />;
                })()}
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>Dock the source</Menu.Label>
            {SOURCE_DOCKS.map((dock) => {
              const Icon = DOCKS[dock].icon;

              return (
                <Menu.Item
                  key={dock}
                  leftSection={<Icon aria-hidden size={ICON + 2} />}
                  onClick={() => {
                    layout.setSourceDock(dock);
                  }}
                  rightSection={
                    dock === layout.sourceDock ? <IconCheck aria-hidden size={ICON} /> : undefined
                  }
                >
                  {DOCKS[dock].label}
                </Menu.Item>
              );
            })}
          </Menu.Dropdown>
        </Menu>
      </Group>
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
    <form aria-label="Run in Python" onSubmit={runModel}>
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

/** What loading a model's document gives: nothing yet, a valid document, or that it has none or none that reads. */
type DocumentLoad =
  | { readonly kind: "loaded"; readonly document: MotesDocument }
  | { readonly kind: "loading" }
  | { readonly kind: "none" };

/** The props of {@link BlockModelSource}. */
interface BlockModelSourceProps {
  /** The model's document. */
  readonly document: MotesDocument;
}

/**
 * The block form of a model in the editor of its three views, under the source panel's header.
 * @param props - The document.
 * @returns The section.
 */
function BlockModelSource(props: BlockModelSourceProps): ReactElement {
  return (
    <Stack
      aria-label="Model source"
      className={sourcePanel}
      component="section"
      flex={1}
      gap="xs"
      mih={0}
      p="xs"
    >
      <DocumentEditor
        document={props.document}
        pythonTools={(text) => <PythonRunForm source={text} />}
        renderBar={(control) => <SourceHeader>{control}</SourceHeader>}
      />
    </Stack>
  );
}

/**
 * The source of a model: a model with a block form opens its document in the editor of blocks, TypeScript and Python; any other shows its example source, as code and syntax-level blocks, or says it is built into the engine.
 * @param props - The model.
 * @returns The section.
 */
export function ModelSource(props: ModelSourceProps): ReactElement {
  const { model } = props;
  const load = DOCUMENTS[`../../../src/models/documents/${model.id}.json`];
  const [loaded, setLoaded] = useState<DocumentLoad>(
    load === undefined ? { kind: "none" } : { kind: "loading" },
  );
  useEffect(() => {
    if (load === undefined) {
      return undefined;
    }
    let live = true;
    void load().then((raw) => {
      const result = checkDocument(raw);
      if (live) {
        setLoaded(result.ok ? { document: result.document, kind: "loaded" } : { kind: "none" });
      }
    });

    return () => {
      live = false;
    };
  }, [load]);
  if (loaded.kind === "loading") {
    // The header is drawn while the document loads, so the panel holds its controls from the start, as a scrollable region must for keyboard users.
    return (
      <Stack
        aria-label="Model source"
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

  return loaded.kind === "loaded" ? (
    <BlockModelSource document={loaded.document} />
  ) : (
    <CodeModelSource model={model} />
  );
}

/** The props of {@link ModelSource}. */
interface ModelSourceProps {
  readonly model: ModelDefinition;
}

/**
 * The source of a model in the block editor, with a switch between its TypeScript and its Python module when it has both. A Python model runs in Pyodide on the motes engine for a number of ticks from a seed, giving the world's tick and the digest of its snapshot, which equal the registered model's for the same seed; an exception it raises is marked on its line.
 * @param props - The model.
 * @returns The section.
 */
function CodeModelSource(props: ModelSourceProps): ReactElement {
  const { model } = props;
  const files = sourcesOf(model);
  const [language, setLanguage] = useState<SourceLanguage>("typescript");
  const [sources, setSources] = useState<Partial<Record<SourceLanguage, string>>>({});
  const [shipped, setShipped] = useState<Partial<Record<SourceLanguage, string>>>({});
  const [diagnostics, setDiagnostics] = useState<readonly SourceDiagnostic[]>([]);
  const file = files.get(language);
  const source = sources[language];

  useEffect(() => {
    if (file === undefined || shipped[language] !== undefined) {
      return undefined;
    }
    let live = true;
    void file.load().then((text) => {
      if (live) {
        setShipped((known) => ({ ...known, [language]: text }));
        setSources((known) => ({ ...known, [language]: text }));
      }
    });

    return () => {
      live = false;
    };
  }, [file, language, shipped]);

  const layout = useLayout();
  if (files.size === 0) {
    return (
      <Text c="dimmed" p="md" size="sm">
        This model is built into the engine and has no example source to show. Its parameters are in
        the side panel, and the world runs on the stage.
      </Text>
    );
  }
  const restore = (): void => {
    setSources((known) => ({ ...known, [language]: shipped[language] }));
  };

  return (
    <Stack
      aria-label="Model source"
      className={sourcePanel}
      component="section"
      flex={1}
      gap="xs"
      mih={0}
      p="xs"
    >
      <SourceHeader>
        {source !== undefined && source !== shipped[language] ? (
          <Button
            color="gray"
            leftSection={<IconRestore aria-hidden size={ICON} />}
            aria-label="Restore the shipped source"
            onClick={restore}
            size="compact-xs"
            variant="subtle"
          >
            <span className={compactHidden}>Restore the shipped source</span>
          </Button>
        ) : undefined}
        {files.size > 1 ? (
          <SegmentedControl
            aria-label="Source language"
            data={[...files.keys()].map((choice) => ({
              label: LANGUAGE_TITLES[choice],
              value: choice,
            }))}
            onChange={(choice) => {
              if (isSourceLanguage(choice)) {
                setLanguage(choice);
                setDiagnostics([]);
              }
            }}
            size="xs"
            value={language}
          />
        ) : undefined}
      </SourceHeader>
      {source !== undefined && file !== undefined ? (
        <ModelEditor
          diagnostics={diagnostics}
          fileName={file.fileName}
          key={language}
          languageSelect={false}
          loadApiTypes={loadMotesModuleTypes}
          loadAsset={loadLanguageAsset}
          onChange={(text) => {
            setSources((known) => ({ ...known, [language]: text }));
          }}
          onViewChange={layout.setEditorView}
          paletteServices={PALETTE_SERVICES}
          source={source}
          view={layout.editorView}
        />
      ) : (
        <div role="status">
          <VisuallyHidden>Loading the source.</VisuallyHidden>
          <Skeleton h={EDITOR_PLACEHOLDER_PX} radius="md" />
        </div>
      )}
      {language === "python" ? (
        <PythonRunForm onDiagnostics={setDiagnostics} source={source} />
      ) : undefined}
    </Stack>
  );
}
