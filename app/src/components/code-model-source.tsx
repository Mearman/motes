import { Button, Group, Stack, Text, useComputedColorScheme } from "@mantine/core";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconPuzzle from "@tabler/icons-react/icons/IconPuzzle";
import { useEffect, useMemo } from "react";
import type { ReactElement } from "react";
import type { CodeLanguage } from "../document-editor/controller.ts";
import { LANGUAGE_NAMES } from "../runtime/code-language.ts";
import { readDialect } from "../runtime/dialect.ts";
import type { PythonRunRequest, PythonRunResult } from "../runtime/python.ts";
import { paneNote } from "../document-editor/document-editor.css.ts";
import { DocumentCodeView, UNMARKED } from "../document-editor/document-code-view.tsx";
import { atLine } from "../document-editor/pane-note.ts";
import { failureMarks } from "../document-editor/stage-findings.ts";
import { usePythonRun } from "../hooks/use-python-run.ts";
import { useStageFailure } from "../workbench/status-store.ts";
import { setFailureMarked, useFailureAsked } from "../workbench/trace-store.ts";
import { codePane } from "./code-model-source.css.ts";
import { failureText } from "./pages.css.ts";
import { sourceHeader, sourcePanel } from "./model-source.css.ts";
import { SourceHeader } from "./model-source.tsx";
import { PythonRunForm } from "./python-run-form.tsx";

const ICON = 14;
/** The code view's findings: none, since code outside the dialect is not read as a document and is not type checked. */
const NO_DIAGNOSTICS: readonly [] = [];

/** How the stage runs a model written with the model API. */
interface StageRun {
  /** Whether the stage holds the world the code builds, after which the header's button runs it. */
  readonly built: boolean;
  /** Whether the code is being loaded and its world built. */
  readonly building: boolean;
  /** Why the code did not load or build, or undefined. */
  readonly failure: string | undefined;
  /** Builds the world from the code on the stage. */
  readonly onRun: () => void;
}

/** How Python that builds a `World` with the engine alone runs: in Pyodide, from the form under its code. */
interface PythonRun {
  /** The seed and the ticks the run form opens with: the link's. */
  readonly initial: { readonly seed: number; readonly ticks: number };
  /** Called with the seed and the ticks of each run that ends with a world. */
  readonly onRan: (seed: number, ticks: number) => void;
  /** Runs the model in Pyodide. */
  readonly run: (request: PythonRunRequest) => Promise<PythonRunResult>;
}

/** The properties of {@link CodeRunForm}. */
interface CodeRunFormProps {
  readonly python: PythonRun;
  readonly source: string;
}

/**
 * The run form of a model written as code, whose run is held for as long as the code can only be run from it.
 * @param props - How the code runs, and the code.
 * @returns The form.
 */
function CodeRunForm(props: CodeRunFormProps): ReactElement {
  const run = usePythonRun(props.python);

  return <PythonRunForm python={run} source={props.source} />;
}

/** The properties of {@link CodeModelSource}. */
export interface CodeModelSourceProps {
  readonly language: CodeLanguage;
  /** The code as it stands. */
  readonly text: string;
  /** Called with the code after each edit. */
  readonly onEdit: (text: string) => void;
  /** Called with the code to show it as its three views, offered while it reads as the block dialect. */
  readonly onDialect: (text: string) => void;
  /** The stage's run, or undefined for code the stage cannot run, which has no button for it. */
  readonly stage: StageRun | undefined;
  /** The run form, or undefined for code that has none. */
  readonly python: PythonRun | undefined;
}

/**
 * The source panel of a model written as code outside the block dialect: its one language in a code view, editable, with a line in place of the blocks saying why there are none, and the way it runs: on the stage from the header's button, or in Pyodide from the form under the code.
 * @param props - The language, the code and how it runs.
 * @returns The section.
 */
export function CodeModelSource(props: CodeModelSourceProps): ReactElement {
  const { language, onDialect, onEdit, python, stage, text } = props;
  const dark = useComputedColorScheme("light") === "dark";
  const name = LANGUAGE_NAMES[language];
  const asked = useFailureAsked();
  const stopped = useStageFailure();
  // Where the code on the stage stopped, while the view still shows that code.
  const failures = useMemo(
    () => (stopped === undefined ? UNMARKED : failureMarks(text, stopped)),
    [stopped, text],
  );
  const from = failures[0]?.from;
  const reveal = useMemo(
    () => (from === undefined ? undefined : { asked: asked !== undefined, from }),
    [asked, from],
  );
  useEffect(() => {
    setFailureMarked(from !== undefined);

    return () => {
      setFailureMarked(false);
    };
  }, [from]);
  const read = useMemo(() => readDialect(language, text), [language, text]);
  const label = (
    <Text c="dimmed" component="span" size="xs">
      {name}
    </Text>
  );
  let header: ReactElement;
  if (stage === undefined) {
    header = (
      <Group className={sourceHeader} gap="xs" wrap="nowrap">
        {label}
      </Group>
    );
  } else if (stage.built) {
    header = <SourceHeader>{label}</SourceHeader>;
  } else {
    header = (
      <Group className={sourceHeader} gap="xs" justify="space-between" wrap="nowrap">
        <Button
          color="moss"
          leftSection={<IconPlayerPlay aria-hidden size={ICON} />}
          loading={stage.building}
          onClick={stage.onRun}
          size="compact-sm"
        >
          Run the code
        </Button>
        {label}
      </Group>
    );
  }

  return (
    <Stack
      aria-label="Model source"
      className={sourcePanel}
      component="section"
      data-source-ready={true}
      flex={1}
      gap="xs"
      mih={0}
      p="xs"
    >
      {header}
      {read.document === undefined ? (
        <Text c="dimmed" size="xs">
          {read.reason}
        </Text>
      ) : (
        <Group gap="xs" justify="space-between">
          <Text c="dimmed" size="xs">
            This code reads as the block dialect.
          </Text>
          <Button
            leftSection={<IconPuzzle aria-hidden size={ICON} />}
            onClick={() => {
              onDialect(text);
            }}
            size="compact-sm"
            variant="light"
          >
            Show as blocks and code
          </Button>
        </Group>
      )}
      {stage?.failure === undefined ? undefined : (
        <Text c="red" className={failureText} ff="monospace" role="alert" size="xs">
          {stage.failure}
        </Text>
      )}
      <section aria-label={name} className={codePane}>
        <DocumentCodeView
          dark={dark}
          diagnostics={NO_DIAGNOSTICS}
          failures={failures}
          language={language}
          onEdit={onEdit}
          readOnly={false}
          reveal={reveal}
          text={text}
        />
        <div aria-live="polite">
          {failures.map((mark) => (
            <Text c="red" className={paneNote} component="p" key={mark.from} size="xs">
              {atLine(text, mark.from, mark.message)}
            </Text>
          ))}
        </div>
      </section>
      {python === undefined ? undefined : <CodeRunForm python={python} source={text} />}
    </Stack>
  );
}
