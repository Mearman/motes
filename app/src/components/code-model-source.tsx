import { Button, Group, Stack, Text, useComputedColorScheme } from "@mantine/core";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import { useMemo } from "react";
import type { ReactElement } from "react";
import { LANGUAGE_NAMES } from "../runtime/code-language.ts";
import { noBlocksReason } from "../runtime/no-blocks.ts";
import type { PythonRunRequest, PythonRunResult } from "../runtime/python.ts";
import { DocumentCodeView } from "../document-editor/document-code-view.tsx";
import { codePane } from "./code-model-source.css.ts";
import { sourceHeader, sourcePanel } from "./model-source.css.ts";
import { PythonRunForm, SourceHeader } from "./model-source.tsx";

const ICON = 14;
/** The code view's findings: none, since code outside the dialect is not read as a document and is not type checked. */
const NO_DIAGNOSTICS: readonly [] = [];

/** What the source panel of a model written as code is given, whatever its language. */
interface CodeSourceCommon {
  /** The code as it stands. */
  readonly text: string;
  /** Called with the code after each edit. */
  readonly onEdit: (text: string) => void;
}

/** A model written as TypeScript, which runs on the stage once Run is pressed. */
interface TypeScriptSource extends CodeSourceCommon {
  readonly language: "typescript";
  /** Whether the stage can run the code: code written with the model API can, code that builds a `World` with the engine's `createWorld` cannot, and has no Run. */
  readonly runnable: boolean;
  /** Whether the stage holds the world the code builds, after which the header's Run plays it. */
  readonly built: boolean;
  /** Whether the code is being loaded and its world built. */
  readonly building: boolean;
  /** Why the code did not load or build, or undefined. */
  readonly failure: string | undefined;
  /** Builds the world from the code on the stage. */
  readonly onRun: () => void;
}

/** A model written as Python, which runs in Pyodide from the form under its code. */
interface PythonSource extends CodeSourceCommon {
  readonly language: "python";
  /** The seed and the ticks the run form opens with: the link's. */
  readonly initial: { readonly seed: number; readonly ticks: number };
  /** Called with the seed and the ticks of each run that ends with a world. */
  readonly onRan: (seed: number, ticks: number) => void;
  /** Runs the model in Pyodide. */
  readonly run: (request: PythonRunRequest) => Promise<PythonRunResult>;
}

/** The properties of {@link CodeModelSource}. */
export type CodeModelSourceProps = PythonSource | TypeScriptSource;

/**
 * The source panel of a model written as code outside the block dialect: its one language in a code view, editable, with a line in place of the blocks saying why there are none, and the way it runs. TypeScript runs on the stage from the header's Run; Python runs in Pyodide from the form under the code.
 * @param props - The language, the code and how it runs.
 * @returns The section.
 */
export function CodeModelSource(props: CodeModelSourceProps): ReactElement {
  const { language, onEdit, text } = props;
  const dark = useComputedColorScheme("light") === "dark";
  const name = LANGUAGE_NAMES[language];
  const reason = useMemo(() => noBlocksReason(language, text), [language, text]);
  const label = (
    <Text c="dimmed" component="span" size="xs">
      {name}
    </Text>
  );
  let header: ReactElement;
  if (props.language === "python" || !props.runnable) {
    header = (
      <Group className={sourceHeader} gap="xs" wrap="nowrap">
        {label}
      </Group>
    );
  } else if (props.built) {
    header = <SourceHeader>{label}</SourceHeader>;
  } else {
    header = (
      <Group className={sourceHeader} gap="xs" justify="space-between" wrap="nowrap">
        <Button
          color="moss"
          leftSection={<IconPlayerPlay aria-hidden size={ICON} />}
          loading={props.building}
          onClick={props.onRun}
          size="compact-sm"
        >
          Run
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
      <Text c="dimmed" size="xs">
        {reason}
      </Text>
      {props.language === "typescript" && props.failure !== undefined ? (
        <Text c="red" ff="monospace" role="alert" size="xs">
          {props.failure}
        </Text>
      ) : undefined}
      <section aria-label={name} className={codePane}>
        <DocumentCodeView
          dark={dark}
          diagnostics={NO_DIAGNOSTICS}
          language={language}
          onEdit={onEdit}
          readOnly={false}
          text={text}
        />
      </section>
      {props.language === "python" ? (
        <PythonRunForm initial={props.initial} onRan={props.onRan} run={props.run} source={text} />
      ) : undefined}
    </Stack>
  );
}
