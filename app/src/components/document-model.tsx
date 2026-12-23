import { canonicalJson } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type { ModelReference, ViewerState } from "@mearman/motes/web";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import type { TypedCode } from "../document-editor/controller.ts";
import { documentModel, printedModel } from "../runtime/printed.ts";
import { setOpenModel } from "../workbench/status-store.ts";
import { Contained } from "./error-boundary.tsx";
import { ModelLayout } from "./model-layout.tsx";
import type { DocumentSource as DocumentSourceComponent } from "./model-source.tsx";
import { EditorSkeleton } from "./states.tsx";
import { Viewer } from "./viewer.tsx";

/**
 * The editor of the document's three views, loaded apart from the page as a library model's is. React keeps a failed load, so trying again needs a new component.
 * @returns The lazily loaded component.
 */
function lazyDocumentSource(): LazyExoticComponent<typeof DocumentSourceComponent> {
  return lazy(async () => {
    const module = await import("./model-source.tsx");

    return { default: module.DocumentSource };
  });
}

/** The document as it stands, and the model as the address carries it. */
interface Shown {
  readonly document: MotesDocument;
  readonly link: ModelReference;
}

/** The properties of {@link DocumentModel}. */
interface DocumentModelProps {
  readonly document: MotesDocument;
  /** The link's state: the seed, the tick, the values and the view. */
  readonly state: ViewerState;
  /** The code the document was read from, or undefined for a document the link carries itself. */
  readonly typed: TypedCode | undefined;
}

/**
 * A model of the user's own as its three views: a document a link carries, or one read from code of the block dialect. The stage runs the program printed from the document, never the link's own text, so it runs as the page opens, as an edited library model does. The address carries the code as it was written until an edit changes the document, and the document from then on.
 * @param props - The document, the link's state and the code it was read from.
 * @returns The page.
 */
export function DocumentModel(props: DocumentModelProps): ReactElement {
  const { document: opened, state, typed } = props;
  const [DocumentSource, setDocumentSource] = useState(lazyDocumentSource);
  const [opening] = useState((): Shown => ({
    document: opened,
    link:
      typed === undefined
        ? { document: opened, kind: "document" }
        : { kind: "source", source: typed.text },
  }));
  const [shown, setShown] = useState(opening);
  const { document, link } = shown;
  const model = useMemo(() => documentModel(document), [document]);
  const printed = useMemo(() => printedModel(document), [document]);
  const { title } = model;
  useEffect(() => {
    setOpenModel({ engine: state.engine, id: undefined, title });

    return () => {
      setOpenModel(undefined);
    };
  }, [state.engine, title]);

  return (
    <ModelLayout
      source={
        <Contained
          name="The editor"
          onRetry={() => {
            setDocumentSource(lazyDocumentSource);
          }}
        >
          <Suspense fallback={<EditorSkeleton />}>
            <DocumentSource
              document={opened}
              onDocument={(next) => {
                setShown(
                  canonicalJson(next) === canonicalJson(opened)
                    ? opening
                    : { document: next, link: { document: next, kind: "document" } },
                );
              }}
              typed={typed}
            />
          </Suspense>
        </Contained>
      }
      stage={<Viewer initial={state} link={link} model={model} printed={printed} />}
    />
  );
}
