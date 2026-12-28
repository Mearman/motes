import type { ModelDefinition } from "@mearman/motes-wasm";
import { documentHash } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type { TypedCode } from "../document-editor/controller.ts";
import { DocumentEditor } from "../document-editor/document-editor.tsx";
import { Button, Group, Skeleton, Stack, VisuallyHidden } from "@mantine/core";
import IconPlayerPlay from "@tabler/icons-react/icons/IconPlayerPlay";
import IconPlayerStop from "@tabler/icons-react/icons/IconPlayerStop";
import { useEffect, useId, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { stageFindings } from "../document-editor/stage-findings.ts";
import { usePythonRun } from "../hooks/use-python-run.ts";
import { templateLoader } from "../templates.ts";
import { togglePlaying } from "../workbench/commands.tsx";
import { useLayout } from "../workbench/layout.tsx";
import { BOTTOM_BLOCKS_HEIGHT } from "../workbench/sizes.ts";
import {
  didNotStart,
  isStuck,
  useStageFailure,
  useWorkbenchStatus,
} from "../workbench/status-store.ts";
import {
  setFailureMarked,
  setSourceDocument,
  useFailureAsked,
  useShownStep,
} from "../workbench/trace-store.ts";
import { PythonRunForm } from "./python-run-form.tsx";
import { sourceHeader, sourcePanel, sourcePanelForBlocks } from "./model-source.css.ts";
import { LoadingLabel } from "./states.tsx";

const ICON = 14;
/** The height the editor is drawn at while its source loads, in pixels, so the panel does not jump when it arrives. */
const EDITOR_PLACEHOLDER_PX = 420;

/** The props of {@link SourceHeader}. */
interface SourceHeaderProps {
  /** What the view of the source adds to the header, between the button that runs the model and the dock menu. */
  readonly children?: ReactNode;
}

/**
 * The source panel's header: the button that runs or stops the model on the stage, as Play does, and what the view of the source adds. The dock the source is in names it and moves it.
 * @param props - What the view of the source adds to the header.
 * @returns The header.
 */
export function SourceHeader(props: SourceHeaderProps): ReactElement {
  const { children } = props;
  const { run: simulation } = useWorkbenchStatus();
  const running = simulation?.playing === true;
  const stuck = simulation !== undefined && isStuck(simulation);
  const reasonId = useId();

  return (
    // The header wraps: the button that runs the model, the switcher of views and the prompt to enlarge the panel are each whole and share a row only while they fit, since in a row that cannot wrap they shrink, and cut their words, in a source panel narrower than the three of them.
    <Group className={sourceHeader} gap="xs" justify="space-between" wrap="wrap">
      {stuck ? (
        <VisuallyHidden id={reasonId}>
          {didNotStart(simulation) ? "The model did not start" : "The model stopped with an error"},
          and is built again when its source, its seed or a parameter changes.
        </VisuallyHidden>
      ) : undefined}
      <Button
        aria-describedby={stuck ? reasonId : undefined}
        {...(running ? { color: "red" } : {})}
        disabled={stuck}
        leftSection={
          running ? (
            <IconPlayerStop aria-hidden size={ICON} />
          ) : (
            <IconPlayerPlay aria-hidden size={ICON} />
          )
        }
        onClick={togglePlaying}
        size="compact-sm"
        // Play above the world does the same and is in view with it, so only that one is filled.
        variant={running ? "light" : "default"}
      >
        {running ? "Stop model" : "Run model"}
      </Button>
      {children}
    </Group>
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
  const traced = useShownStep();
  const asked = useFailureAsked();
  const python = usePythonRun();
  const [document, setDocument] = useState(props.document);
  useEffect(() => {
    setSourceDocument(document);

    return () => {
      setSourceDocument(undefined);
    };
  }, [document]);
  const marked = useMemo(
    () => failure !== undefined && stageFindings(document, failure).length > 0,
    [document, failure],
  );
  useEffect(() => {
    setFailureMarked(marked);

    return () => {
      setFailureMarked(false);
    };
  }, [marked]);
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
      className={props.opensForBlocks === true ? sourcePanelForBlocks : sourcePanel}
      component="section"
      flex={1}
      gap="xs"
      p="xs"
    >
      <DocumentEditor
        asked={asked}
        document={props.document}
        failure={failure}
        typed={props.typed}
        opensForBlocks={props.opensForBlocks === true}
        onDocument={(next) => {
          setDocument(next);
          props.onDocument?.(next);
        }}
        traced={traced}
        {...(enlarge === undefined ? {} : { onEnlarge: enlarge })}
        pythonTools={({ accepted, text }) => (
          <PythonRunForm checkable={accepted} python={python} source={text} />
        )}
        raised={python.raised}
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
