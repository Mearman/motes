import { Stack, Text, Title, useComputedColorScheme } from "@mantine/core";
import type { ReactElement, ReactNode } from "react";
import type { Pane } from "./controller.ts";
import { DocumentCodeView } from "./document-code-view.tsx";
import { PaneEditor } from "./pane-editor.tsx";
import { useTypeProblems } from "./type-check.ts";

/** The props of the editor of a program that has no blocks. */
export interface ProgramEditorProps {
  /** The program's TypeScript, which imports the engine by its package name. */
  readonly typescript: string;
  /** The program's Python, whose `build(seed)` gives a world the Run form runs. */
  readonly python: string;
  /** What the Blocks view says: why the program has no blocks and which constructs it uses that the dialect cannot yet express. */
  readonly codeOnly: ReactNode;
  /** What the Python view shows under its code, given the code: the run in Pyodide. */
  readonly pythonTools?: (text: string) => ReactNode;
  /** Places the control that picks the views, as the source panel puts it in its header's row. */
  readonly renderBar?: (control: ReactNode) => ReactNode;
}

/** The props of the TypeScript view of a program, which is type checked while it is shown. */
interface CheckedProgramProps {
  readonly dark: boolean;
  readonly text: string;
}

/**
 * The TypeScript of a program, read only, with the problems of types the language service finds in it, checked only while the view is shown.
 * @param props - The text.
 * @returns The view.
 */
function CheckedProgram(props: CheckedProgramProps): ReactElement {
  const typeCheck = useTypeProblems(props.text, true);

  return (
    <DocumentCodeView
      dark={props.dark}
      diagnostics={[]}
      language="typescript"
      onEdit={() => undefined}
      readOnly
      text={props.text}
      typeCheck={typeCheck}
    />
  );
}

/** The props of the Blocks view of a program that has none. */
interface CodeOnlyBlocksProps {
  readonly children: ReactNode;
}

/**
 * The Blocks view of a program outside the dialect: the reason it has none, in the place the blocks would be, so that the three views are always there to pick.
 * @param props - What to say.
 * @returns The view.
 */
function CodeOnlyBlocks(props: CodeOnlyBlocksProps): ReactElement {
  return (
    <Stack
      aria-label="Blocks, code only"
      role="region"
      component="div"
      gap="xs"
      h="100%"
      p="sm"
      style={{ overflow: "auto" }}
      // The view scrolls when its text is longer than its frame, so it is a tab stop, as a scrollable region must be for keyboard users.
      tabIndex={0}
    >
      <Title order={3} size="h5">
        Code only
      </Title>
      <Text size="sm">{props.children}</Text>
    </Stack>
  );
}

/**
 * The source of a model that has no document: the Blocks view says it is code only, and the TypeScript and Python are the program a user can read and run.
 * @param props - The program.
 * @returns The editor.
 */
export function ProgramEditor(props: ProgramEditorProps): ReactElement {
  const { codeOnly, pythonTools, python, renderBar, typescript } = props;
  const dark = useComputedColorScheme("light") === "dark";
  const renderPane = (pane: Pane): ReactElement => {
    if (pane === "blocks") {
      return <CodeOnlyBlocks>{codeOnly}</CodeOnlyBlocks>;
    }
    if (pane === "typescript") {
      return <CheckedProgram dark={dark} text={typescript} />;
    }

    return (
      <>
        <DocumentCodeView
          dark={dark}
          diagnostics={[]}
          language="python"
          onEdit={() => undefined}
          readOnly
          text={python}
        />
        {pythonTools?.(python)}
      </>
    );
  };

  return <PaneEditor renderPane={renderPane} {...(renderBar === undefined ? {} : { renderBar })} />;
}
