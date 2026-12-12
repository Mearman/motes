import { languageFor, languages } from "@mearman/motes/blocks";
import type {
  ApiTypes,
  Language,
  LoadAsset,
  PaletteEntry,
  SourceDiagnostic,
} from "@mearman/motes/blocks";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { BlocksView } from "./blocks-view.tsx";
import { CodeView } from "./code-view.tsx";
import { EDITOR_STYLES } from "./editor-styles.ts";

/** Which views of the program the editor shows. */
export type EditorView = "blocks" | "code" | "split";

/**
 * The props of {@link ModelEditor}.
 */
export interface ModelEditorProps {
  /** The model's source, the editor's only truth: it is never rewritten unless the user edits it. */
  readonly source: string;
  /**
   * Called with the new source after each edit in either view; switching views never calls it.
   * @param source - The edited source.
   */
  readonly onChange: (source: string) => void;
  /** The view shown, first or always: blocks, code, or both side by side. Defaults to blocks. */
  readonly view?: EditorView;
  /**
   * Called when the user picks another view. Without it the editor keeps the choice itself.
   * @param view - The view picked.
   */
  readonly onViewChange?: (view: EditorView) => void;
  /** The model's file name, whose extension picks the language first shown. Defaults to `model.ts`. */
  readonly fileName?: string;
  /** Problems found outside the editor, such as a failed run, marked beside the editor's own. */
  readonly diagnostics?: readonly SourceDiagnostic[];
  /**
   * Loads the declarations the palette checks the source against, on first use. Without it the toolbox offers the language's templates only and only syntax errors are shown.
   * @returns The declarations.
   */
  readonly loadApiTypes?: () => Promise<ApiTypes>;
  /** The colour scheme. Defaults to the system's. */
  readonly colourScheme?: "dark" | "light";
  /** Fetches the files a language's parser loads, such as Python's grammar compiled to WebAssembly. */
  readonly loadAsset: LoadAsset;
}

const VIEWS: readonly { readonly id: EditorView; readonly label: string }[] = [
  { id: "blocks", label: "Blocks" },
  { id: "code", label: "Code" },
  { id: "split", label: "Split" },
];
/** The names a palette offers, best first, and the type problems it found. */
interface Palette {
  readonly entries: readonly PaletteEntry[];
  readonly problems: readonly SourceDiagnostic[];
}
/** The palette before one has been checked in the language shown: no names and no problems. */
const NO_PALETTE: Palette = { entries: [], problems: [] };
/** How long the source must be still before it is checked again, in milliseconds. */
const CHECK_SETTLE_MS = 500;
const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeToScheme(notify: () => void): () => void {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener("change", notify);

  return () => {
    query.removeEventListener("change", notify);
  };
}

function systemIsDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

function serverScheme(): boolean {
  return false;
}

/**
 * The file name a source has when shown in a language: its own when its extension is one of the language's, otherwise the same name with the language's first extension, since a language's checker finds a file only under a name of its own language.
 * @param language - The language the source is shown in.
 * @param fileName - The source's file name.
 * @returns The file name in that language.
 * @throws Error when the language reads no file extension.
 */
export function fileNameIn(language: Language, fileName: string): string {
  if (language.extensions.some((extension) => fileName.endsWith(extension))) {
    return fileName;
  }
  const [extension] = language.extensions;
  if (extension === undefined) {
    throw new Error(`${language.title} reads no file extension`);
  }
  const dot = fileName.lastIndexOf(".");

  return `${dot === -1 ? fileName : fileName.slice(0, dot)}${extension}`;
}

/**
 * The palette's names and type problems for a source, checked once the source has settled.
 * @param language - The language.
 * @param source - The source.
 * @param context - The file name and the declarations' loader.
 * @returns The names offered, best first, and the problems found.
 */
function usePalette(
  language: Language | undefined,
  source: string,
  context: Readonly<{ fileName: string; loadApiTypes: (() => Promise<ApiTypes>) | undefined }>,
): Palette {
  const { fileName, loadApiTypes } = context;
  // The result remembers the language it was checked in: a palette's names and problems are that language's syntax kinds, which another language cannot draw.
  const [result, setResult] = useState<Palette & { readonly languageId: string }>();
  useEffect(() => {
    if (loadApiTypes === undefined || language === undefined) {
      return undefined;
    }
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        const service = await language.paletteSource(await loadApiTypes());
        const palette = service.paletteFor(source, { fileName: `/${fileName}` });
        if (live) {
          setResult({
            entries: palette.entries,
            languageId: language.id,
            problems: palette.diagnostics,
          });
        }
      })();
    }, CHECK_SETTLE_MS);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [fileName, language, loadApiTypes, source]);

  return result === undefined || result.languageId !== language?.id ? NO_PALETTE : result;
}

/** Languages whose parsers have loaded, shared by every editor on the page. */
const loadedLanguages = new Set<string>();

/**
 * Whether a language can parse yet: one that reads no files has nothing to load.
 * @param language - The language.
 * @returns Whether its parser is ready.
 */
function isReady(language: Language): boolean {
  return language.assets.length === 0 || loadedLanguages.has(language.id);
}

/**
 * The chosen language once its parser has loaded, loading it on first use.
 * @param language - The language chosen.
 * @param loadAsset - Fetches the files its parser loads.
 * @returns The language when it is ready, `undefined` while it loads, and why it failed to load, if it did.
 */
function useLoadedLanguage(
  language: Language,
  loadAsset: LoadAsset,
): { readonly ready: Language | undefined; readonly failure: string | undefined } {
  const [, setLoaded] = useState(0);
  const [failure, setFailure] = useState<{ readonly id: string; readonly message: string }>();
  useEffect(() => {
    if (isReady(language)) {
      return undefined;
    }
    let live = true;
    language.load(loadAsset).then(
      () => {
        loadedLanguages.add(language.id);
        if (live) {
          setLoaded((count) => count + 1);
        }
      },
      (error: unknown) => {
        if (live) {
          setFailure({
            id: language.id,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );

    return () => {
      live = false;
    };
  }, [language, loadAsset]);

  return {
    failure: failure?.id === language.id ? failure.message : undefined,
    ready: isReady(language) ? language : undefined,
  };
}

/**
 * The model editor: the source as blocks, as code, or both, with a toggle between them and a choice of language. Switching views never changes the source by a character; an edit in one view is printed back to the source and shown in the other once typing settles. Syntax errors are shown at once, as a count beside the toggle, underlined in the code and marked on the blocks they fall in, and broken code still shows as blocks.
 * @param props - The editor's props.
 * @returns The editor.
 */
export function ModelEditor(props: ModelEditorProps): ReactElement {
  const {
    colourScheme,
    diagnostics = [],
    fileName = "model.ts",
    loadApiTypes,
    loadAsset,
    onChange,
    onViewChange,
    source,
    view = "blocks",
  } = props;
  const [chosenView, setChosenView] = useState(view);
  const shownView = onViewChange === undefined ? chosenView : view;
  const [language, setLanguage] = useState<Language>(
    () => languageFor(fileName) ?? languages[0] ?? languageOrThrow(),
  );
  const systemDark = useSyncExternalStore(subscribeToScheme, systemIsDark, serverScheme);
  const dark = colourScheme === undefined ? systemDark : colourScheme === "dark";
  const { failure, ready } = useLoadedLanguage(language, loadAsset);
  const shownName = fileNameIn(language, fileName);
  const syntaxErrors = useMemo(
    () => (ready === undefined ? [] : ready.syntaxErrors(source, shownName)),
    [ready, shownName, source],
  );
  const palette = usePalette(ready, source, { fileName: shownName, loadApiTypes });
  const problems = useMemo(
    () => [
      ...syntaxErrors,
      ...palette.problems.filter((problem) => !problem.syntactic),
      ...diagnostics,
    ],
    [diagnostics, palette.problems, syntaxErrors],
  );
  const pick = (next: EditorView): void => {
    setChosenView(next);
    onViewChange?.(next);
  };
  let status = `Loading the ${language.title} parser`;
  if (failure !== undefined) {
    status = `The ${language.title} parser did not load: ${failure}`;
  } else if (ready !== undefined) {
    status =
      syntaxErrors.length === 0
        ? "No syntax errors"
        : `${String(syntaxErrors.length)} syntax ${syntaxErrors.length === 1 ? "error" : "errors"}`;
  }

  return (
    <section aria-label="Model editor" className="motes-editor">
      <style>{EDITOR_STYLES}</style>
      <div className="motes-editor-bar">
        <div aria-label="View" role="tablist">
          {VIEWS.map((option) => (
            <button
              aria-selected={shownView === option.id}
              key={option.id}
              onClick={() => {
                pick(option.id);
              }}
              role="tab"
              type="button"
            >
              {option.label}
            </button>
          ))}
        </div>
        <label>
          Language{" "}
          <select
            onChange={(event) => {
              const next = languages.find((candidate) => candidate.id === event.target.value);
              if (next !== undefined) {
                setLanguage(next);
              }
            }}
            value={language.id}
          >
            {languages.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.title}
              </option>
            ))}
          </select>
        </label>
        <span
          className="motes-editor-status"
          data-problems={failure !== undefined || syntaxErrors.length > 0}
          role="status"
        >
          {status}
        </span>
      </div>
      <div className="motes-editor-panes" data-view={shownView}>
        <div className="motes-editor-pane" hidden={shownView === "code"}>
          {ready === undefined ? undefined : (
            <BlocksView
              dark={dark}
              diagnostics={problems}
              entries={palette.entries}
              fileName={shownName}
              key={ready.id}
              language={ready}
              onEdit={onChange}
              source={source}
              visible={shownView !== "code"}
            />
          )}
        </div>
        <div className="motes-editor-pane" hidden={shownView === "blocks"}>
          <CodeView
            dark={dark}
            diagnostics={problems}
            fileName={shownName}
            language={language}
            onEdit={onChange}
            source={source}
          />
        </div>
      </div>
    </section>
  );
}

function languageOrThrow(): never {
  throw new Error("no language is registered");
}
