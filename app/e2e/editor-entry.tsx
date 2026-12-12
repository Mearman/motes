import "@mantine/core/styles.css";
import { MantineProvider } from "@mantine/core";
import type { LoadAsset } from "@mearman/motes/blocks";
import { createElement, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { ModelEditor } from "../src/editor/editor.tsx";
import { resolver, theme } from "../src/theme/theme.ts";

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

/**
 * Reads a parser's file the page was given as base64 under `motesAssets`, by its package path, since the bundle is loaded into a blank page with nothing to fetch from.
 * @param path - The file's package path.
 * @returns The file's bytes.
 */
const loadAsset: LoadAsset = async (path) => {
  const assets: unknown = Reflect.get(globalThis, "motesAssets");
  const encoded: unknown =
    typeof assets === "object" && assets !== null ? Reflect.get(assets, path) : undefined;
  if (typeof encoded !== "string") {
    throw new TypeError(`the page was not given ${path}`);
  }
  const response = await fetch(`data:application/wasm;base64,${encoded}`);

  return new Uint8Array(await response.arrayBuffer());
};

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
    loadAsset,
    onChange: setSource,
    source,
  });
}

const container = document.createElement("div");
document.body.append(container);
// The editor draws with Mantine in the app's theme, as the app's root provides it.
createRoot(container).render(
  createElement(
    MantineProvider,
    { cssVariablesResolver: resolver, defaultColorScheme: "light", theme },
    createElement(Harness),
  ),
);
