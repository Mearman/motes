import { createElement, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { ModelEditor } from "../src/editor/editor.tsx";

/** The page's handle on the editor: the source it holds after every edit, which the browser check reads. */
interface EditorProbe {
  source: string;
}

function readInitial(): { readonly fileName: string; readonly source: string } {
  const fileName: unknown = Reflect.get(globalThis, "motesFileName");
  const source: unknown = Reflect.get(globalThis, "motesSource");
  if (typeof fileName !== "string" || typeof source !== "string") {
    throw new TypeError("the page must set motesFileName and motesSource before the editor loads");
  }

  return { fileName, source };
}

const initial = readInitial();
const probe: EditorProbe = { source: initial.source };
Reflect.set(globalThis, "motesEditor", probe);

function Harness(): ReactElement {
  const [source, setSource] = useState(initial.source);
  useEffect(() => {
    probe.source = source;
  }, [source]);

  return createElement(ModelEditor, {
    fileName: initial.fileName,
    onChange: setSource,
    source,
  });
}

const container = document.createElement("div");
document.body.append(container);
createRoot(container).render(createElement(Harness));
