import "@mantine/core/styles.css";
import { Box, MantineProvider } from "@mantine/core";
import { checkDocument } from "@mearman/motes/document";
import type { Diagnostic, MotesDocument } from "@mearman/motes/document";
import { createElement, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { DocumentBlocksView } from "../src/blocks/document-blocks-view.tsx";
import type { BlocksEdit } from "../src/blocks/document-blocks-view.tsx";
import { resolver, theme } from "../src/theme/theme.ts";

/** The page's handle on the view, which the browser check reads: the document after every valid edit, the findings of the last edit, and how many edits there were. */
interface BlocksProbe {
  document: MotesDocument;
  diagnostics: readonly Diagnostic[];
  edits: number;
}

function readInitial(): { readonly document: MotesDocument; readonly dark: boolean } {
  const raw: unknown = Reflect.get(globalThis, "motesDocument");
  const scheme: unknown = Reflect.get(globalThis, "motesScheme");
  const result = checkDocument(raw);
  if (!result.ok) {
    throw new TypeError(
      "the page must set motesDocument to a valid document before the view loads",
    );
  }

  return { dark: scheme === "dark", document: result.document };
}

const initial = readInitial();
const probe: BlocksProbe = { diagnostics: [], document: initial.document, edits: 0 };
Reflect.set(globalThis, "motesBlocks", probe);

/** Counts an edit the view reported, outside the component, since the probe is the page's and not the view's state. */
function countEdit(): void {
  probe.edits += 1;
}

function Harness(): ReactElement {
  const [document, setDocument] = useState(initial.document);
  const [diagnostics, setDiagnostics] = useState<readonly Diagnostic[]>([]);
  useEffect(() => {
    probe.document = document;
    probe.diagnostics = diagnostics;
  }, [diagnostics, document]);

  return createElement(DocumentBlocksView, {
    dark: initial.dark,
    diagnostics,
    document,
    onEdit: (edit: BlocksEdit) => {
      countEdit();
      if (edit.result.ok) {
        setDocument(edit.result.document);
        setDiagnostics([]);
      } else {
        setDiagnostics(edit.result.diagnostics);
      }
    },
    visible: true,
  });
}

const container = document.createElement("div");
document.body.append(container);
const scheme = initial.dark ? "dark" : "light";
// The view draws with Mantine in the app's theme, as the app's root provides it, filling the page.
createRoot(container).render(
  <MantineProvider cssVariablesResolver={resolver} forceColorScheme={scheme} theme={theme}>
    <Box display="flex" h="100vh">
      <Harness />
    </Box>
  </MantineProvider>,
);
