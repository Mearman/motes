import { canonicalJson } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type { ModelReference } from "@mearman/motes/web";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { LazyExoticComponent, ReactElement } from "react";
import { myModels } from "../my-models/my-models.ts";
import type { Opened } from "../open.ts";
import { announce } from "../workbench/output-log.ts";
import { documentModel, printedModel } from "../runtime/printed.ts";
import { setOpenModel } from "../workbench/status-store.ts";
import { Contained } from "./error-boundary.tsx";
import { FirstModelHint } from "./first-model-hint.tsx";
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
  readonly opened: Extract<Opened, { kind: "document" }>;
}

/**
 * A model of the user's own as its three views: a document a link carries, one read from code of the block dialect, one kept in My models or the blank one. The stage runs the program printed from the document, never the link's own text, so it runs as the page opens, as an edited library model does. The address carries the code as it was written until an edit changes the document, and the document from then on. A model in My models is saved there with each edit, and one that is not offers to be; saving it changes the address and nothing else on the page, so the editor keeps its undo history.
 * @param props - The opened document.
 * @returns The page.
 */
export function DocumentModel(props: DocumentModelProps): ReactElement {
  const { blank, document: opened, saved: openedSaved, state, typed, unviewed } = props.opened;
  const [saved, setSaved] = useState(openedSaved);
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
      // A blank model's world is empty until its first rule is written, so a phone opens on the blocks that write it.
      opensOn={blank ? "source" : "stage"}
      source={
        <Contained
          name="The editor"
          onRetry={() => {
            setDocumentSource(lazyDocumentSource);
          }}
        >
          {blank ? <FirstModelHint /> : undefined}
          <Suspense fallback={<EditorSkeleton />}>
            <DocumentSource
              document={opened}
              opensForBlocks={blank}
              onDocument={(next) => {
                if (saved !== undefined) {
                  const result = myModels.replace(saved, next);
                  if (!result.ok) {
                    announce(
                      "problem",
                      `The edit is not in My models: ${result.reason} Copy a link to keep it.`,
                    );
                  }
                }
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
      stage={
        <Viewer
          initial={state}
          keep={
            saved === undefined
              ? {
                  label: "Save to My models",
                  onKeep: () => {
                    const result = myModels.add(document);
                    if (result.ok) {
                      setSaved(result.id);
                      announce(
                        "success",
                        "Saved to My models, which keeps every edit from here on.",
                      );
                    } else {
                      announce("problem", `The model was not saved: ${result.reason}`);
                    }
                  },
                }
              : undefined
          }
          link={link}
          model={model}
          printed={printed}
          saved={saved}
          unviewed={unviewed}
        />
      }
    />
  );
}
