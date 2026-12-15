import { languageFor, languages, PaletteSupersededError } from "@mearman/motes/blocks";
import type {
  ApiTypes,
  Language,
  LoadAsset,
  PaletteEntry,
  PaletteService,
  SourceDiagnostic,
} from "@mearman/motes/blocks";
import {
  Button,
  Group,
  Loader,
  NativeSelect,
  Popover,
  SegmentedControl,
  Text,
  Tooltip,
  useComputedColorScheme,
} from "@mantine/core";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconCircleCheck from "@tabler/icons-react/icons/IconCircleCheck";
import IconCode from "@tabler/icons-react/icons/IconCode";
import IconLayoutColumns from "@tabler/icons-react/icons/IconLayoutColumns";
import IconPuzzle from "@tabler/icons-react/icons/IconPuzzle";
import { useEffect, useId, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { BlocksView } from "./blocks-view.tsx";
import { CodeView } from "./code-view.tsx";
import {
  bar,
  diagnosticItem,
  diagnosticList,
  editor,
  pane,
  panes,
  status as statusClass,
  statusCount,
  statusText,
} from "./editor.css.ts";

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
  /** Palette services that load their own declarations and check off the page's thread, by language id: a language listed here is checked by its service and never by the language's own palette source, which runs on the page's thread. */
  readonly paletteServices?: Readonly<Record<string, (owner: string) => Promise<PaletteService>>>;
  /** The colour scheme. Defaults to the one the app is drawn in. */
  readonly colourScheme?: "dark" | "light";
  /** Whether the bar offers a choice of the language the source is parsed in. Defaults to true; a page that picks the language itself, such as by showing another file, turns it off so the two choices do not repeat each other. */
  readonly languageSelect?: boolean;
  /** Fetches the files a language's parser loads, such as Python's grammar compiled to WebAssembly. */
  readonly loadAsset: LoadAsset;
}

/** The views of the program, as the view switch offers them. */
export const EDITOR_VIEWS: readonly {
  readonly value: EditorView;
  readonly label: string;
  readonly icon: typeof IconPuzzle;
}[] = [
  { icon: IconPuzzle, label: "Blocks", value: "blocks" },
  { icon: IconCode, label: "Code", value: "code" },
  { icon: IconLayoutColumns, label: "Split", value: "split" },
];
const VIEW_ICON = 14;

/** The state {@link StatusIcon} shows. */
interface StatusIconProps {
  /** Whether the parser, the source or the type check reported a problem. */
  readonly failed: boolean;
  /** Whether the parser has loaded. */
  readonly ready: boolean;
}

/**
 * The syntax status's icon: a spinner while the parser loads, a warning when anything is wrong, a tick when the source parses cleanly.
 * @param props - The status.
 * @returns The icon, hidden from assistive technology, which reads the status's text.
 */
function StatusIcon(props: StatusIconProps): ReactElement {
  if (props.failed) {
    return <IconAlertTriangle aria-hidden size={VIEW_ICON} />;
  }

  return props.ready ? (
    <IconCircleCheck aria-hidden size={VIEW_ICON} />
  ) : (
    <Loader aria-hidden size={VIEW_ICON} />
  );
}

function isEditorView(value: string): value is EditorView {
  return EDITOR_VIEWS.some((option) => option.value === value);
}
/** The names a palette offers, best first, and the type problems it found. */
interface Palette {
  readonly entries: readonly PaletteEntry[];
  readonly problems: readonly SourceDiagnostic[];
  /** Why the last check did not give a palette, which the editor shows; the next change of the source checks again. */
  readonly failure?: string;
}
/** The palette before one has been checked in the language shown: no names and no problems. */
const NO_PALETTE: Palette = { entries: [], problems: [] };
/** What a palette is while it is being checked again: the one before, and no failure. */
/** How long the source must be still before it is checked again, in milliseconds. */
const CHECK_SETTLE_MS = 500;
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
  context: Readonly<{
    fileName: string;
    loadApiTypes: (() => Promise<ApiTypes>) | undefined;
    paletteServices:
      Readonly<Record<string, (owner: string) => Promise<PaletteService>>> | undefined;
    owner: string;
  }>,
): Palette {
  const { fileName, loadApiTypes, owner, paletteServices } = context;
  // The result remembers the language it was checked in: a palette's names and problems are that language's syntax kinds, which another language cannot draw.
  const [result, setResult] = useState<Palette & { readonly languageId: string }>();
  useEffect(() => {
    if (language === undefined) {
      return undefined;
    }
    const offloaded = paletteServices?.[language.id];
    const loadService =
      offloaded === undefined
        ? loadApiTypes === undefined
          ? undefined
          : async () => language.paletteSource(await loadApiTypes())
        : async () => offloaded(owner);
    if (loadService === undefined) {
      return undefined;
    }
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const palette = await (
            await loadService()
          ).paletteFor(source, {
            fileName: `/${fileName}`,
          });
          if (live) {
            setResult({
              entries: palette.entries,
              languageId: language.id,
              problems: palette.diagnostics,
            });
          }
        } catch (error: unknown) {
          // A newer source of this editor replaced this one while it was being checked; its own check follows.
          if (error instanceof PaletteSupersededError || !live) {
            return;
          }
          setResult({
            entries: [],
            failure: error instanceof Error ? error.message : String(error),
            languageId: language.id,
            problems: [],
          });
        }
      })();
    }, CHECK_SETTLE_MS);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [fileName, language, loadApiTypes, owner, paletteServices, source]);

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
    languageSelect = true,
    loadApiTypes,
    loadAsset,
    onChange,
    paletteServices,
    onViewChange,
    source,
    view = "blocks",
  } = props;
  const [chosenView, setChosenView] = useState(view);
  const shownView = onViewChange === undefined ? chosenView : view;
  const [language, setLanguage] = useState<Language>(
    () => languageFor(fileName) ?? languages[0] ?? languageOrThrow(),
  );
  const drawn = useComputedColorScheme("light");
  const dark = (colourScheme ?? drawn) === "dark";
  const owner = useId();
  const { failure, ready } = useLoadedLanguage(language, loadAsset);
  const shownName = fileNameIn(language, fileName);
  const syntaxErrors = useMemo(
    () => (ready === undefined ? [] : ready.syntaxErrors(source, shownName)),
    [ready, shownName, source],
  );
  const palette = usePalette(ready, source, {
    fileName: shownName,
    loadApiTypes,
    owner,
    paletteServices,
  });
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

  if (palette.failure !== undefined) {
    status = `${status}. The type check did not run: ${palette.failure}`;
  }
  const troubled =
    failure !== undefined || syntaxErrors.length > 0 || palette.failure !== undefined;

  return (
    <section aria-label="Model editor" className={editor} data-language={language.id}>
      <div className={bar}>
        <SegmentedControl
          aria-label="View"
          data={EDITOR_VIEWS.map((option) => ({
            label: (
              <Group component="span" gap={4} wrap="nowrap">
                <option.icon aria-hidden size={VIEW_ICON} />
                <span>{option.label}</span>
              </Group>
            ),
            value: option.value,
          }))}
          onChange={(next) => {
            if (isEditorView(next)) {
              pick(next);
            }
          }}
          size="xs"
          value={shownView}
        />
        {languageSelect ? (
          <NativeSelect
            aria-label="Language"
            data={languages.map((candidate) => ({ label: candidate.title, value: candidate.id }))}
            onChange={(event) => {
              const next = languages.find(
                (candidate) => candidate.id === event.currentTarget.value,
              );
              if (next !== undefined) {
                setLanguage(next);
              }
            }}
            size="xs"
            value={language.id}
          />
        ) : undefined}
        <Tooltip label={status}>
          <Text
            c={troubled ? "red" : "dimmed"}
            className={statusClass}
            component="div"
            data-problems={troubled}
            fw={troubled ? "bold" : undefined}
            role="status"
            size="xs"
          >
            <StatusIcon failed={troubled} ready={ready !== undefined} />
            {ready === undefined || failure !== undefined ? undefined : (
              <span aria-hidden className={statusCount}>
                {syntaxErrors.length}
              </span>
            )}
            <span className={statusText} data-testid="editor-status">
              {status}
            </span>
          </Text>
        </Tooltip>
        {problems.length === 0 ? undefined : (
          <Popover position="bottom-end" shadow="md" withinPortal>
            <Popover.Target>
              <Button color="red" size="compact-sm" variant="light">
                {problems.length} {problems.length === 1 ? "issue" : "issues"}
              </Button>
            </Popover.Target>
            <Popover.Dropdown>
              <ul aria-label="Source diagnostics" className={diagnosticList}>
                {problems.map((problem, index) => (
                  <li className={diagnosticItem} key={`${String(problem.start)}-${String(index)}`}>
                    {problem.message}
                  </li>
                ))}
              </ul>
            </Popover.Dropdown>
          </Popover>
        )}
      </div>
      <div className={panes} data-editor-ready={ready !== undefined} data-view={shownView}>
        <div className={pane} hidden={shownView === "code"}>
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
        <div className={pane} hidden={shownView === "blocks"}>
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
