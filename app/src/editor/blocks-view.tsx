import { WorkspaceSearch } from "@blockly/plugin-workspace-search";
import type { Language, PaletteEntry, SourceDiagnostic } from "@mearman/motes/blocks";
import * as Blockly from "blockly/core";
import * as English from "blockly/msg/en";
import { ActionIcon, Tooltip } from "@mantine/core";
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconFocusCentered,
  IconSearch,
  IconZoomIn,
  IconZoomOut,
} from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { BLOCKS_THEMES } from "../theme/blockly-theme.ts";
import { blocksView, tools, workspace as workspaceClass } from "./editor.css.ts";
import { loadProgram, programOf } from "./blockly-blocks.ts";
import { BLOCKLY_MEDIA_DIRECTORY } from "../offline/paths.ts";
import type { SpanMap } from "./blockly-shape.ts";
import { innermostSpan, SourceGate } from "./sync.ts";
import { FIRST_FRAME } from "./framing.ts";
import { toolboxOf } from "./toolbox.ts";

/** The props of the block view. */
export interface BlocksViewProps {
  /** The program text the view draws. */
  readonly source: string;
  readonly language: Language;
  readonly fileName: string;
  /** Called with the printed program after each edit the user makes in the blocks, never for a change of `source`. */
  readonly onEdit: (source: string) => void;
  /** Problems to mark on the blocks they fall in, for the source as given. */
  readonly diagnostics: readonly SourceDiagnostic[];
  /** The names the palette offers, best first. */
  readonly entries: readonly PaletteEntry[];
  /** Whether the view is drawn in the dark scheme; a change swaps the workspace's theme in place, keeping the blocks and the undo history. */
  readonly dark: boolean;
  /** Whether the view is shown, so it can fit itself to its box when it reappears. */
  readonly visible: boolean;
}

// Blockly's core carries no messages; its labels, menus and accessible names read them from the locale.
Blockly.setLocale(
  Object.fromEntries(
    Object.entries(English).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value] as const] : [],
    ),
  ),
);

/** How long a burst of block events must settle before the program is printed, in milliseconds. */
const EDIT_SETTLE_MS = 120;
/** How long the source must be still before the blocks are redrawn from it, so typing in the code view does not redraw on every key, in milliseconds. */
const REDRAW_SETTLE_MS = 400;
/** How much one press of a zoom button scales the workspace, as Blockly's own zoom controls do. */
const ZOOM_STEP = 1;
const ICON = 16;

/** A drawn workspace and what it stands for: the text it last drew or printed, where its blocks lie in the drawn text, and the blocks it marked. */
class BlocksSession {
  public readonly gate: SourceGate;

  private spans: SpanMap | undefined;

  private drawn = "";

  private loading = false;

  private marked: readonly string[] = [];

  public readonly workspace: Blockly.WorkspaceSvg;

  public readonly search: WorkspaceSearch;

  /** Whether the program has been framed, which waits until the workspace has a size: a view drawn hidden has none. */
  private framed = false;

  /**
   * Starts a session on a workspace.
   * @param workspace - The workspace.
   * @param search - Its search bar.
   */
  public constructor(workspace: Blockly.WorkspaceSvg, search: WorkspaceSearch) {
    this.workspace = workspace;
    this.search = search;
    this.gate = new SourceGate("");
  }

  /**
   * Draws a program, keeping the scroll position.
   * @param source - The program text.
   * @param language - Its language.
   * @param fileName - Its file name.
   */
  public redraw(source: string, language: Language, fileName: string): void {
    const { scrollX, scrollY } = this.workspace;
    this.loading = true;
    try {
      this.spans = loadProgram(this.workspace, { fileName, language, source });
    } finally {
      this.loading = false;
    }
    this.gate.drew(source);
    this.drawn = source;
    this.workspace.scroll(scrollX, scrollY);
  }

  /**
   * Frames the program the first time the workspace has a width, as a reader starts at the top of a file: scaled so the blocks the first screen shows fit its width, between {@link FIRST_FRAME}'s scales, with the program's top left corner in view. Where even the least scale cannot fit them, the least scale holds and the left edge stays in view, so every block shows its start and the rest is a scroll away.
   */
  public frameOnce(): void {
    const { height, width } = this.workspace.getMetricsManager().getViewMetrics();
    const box = this.workspace.getBlocksBoundingBox();
    if (this.framed || width <= 0 || box.right <= box.left) {
      return;
    }
    this.framed = true;
    // The first screen reaches furthest down at the least scale, so every block it could show is measured.
    const firstScreen = box.top + height / FIRST_FRAME.minScale;
    const right = Math.max(
      ...this.workspace
        .getTopBlocks(false)
        .flatMap((block) => block.getDescendants(false))
        .map((block) => block.getBoundingRectangleWithoutChildren())
        .filter((rect) => rect.top < firstScreen)
        .map((rect) => rect.right),
    );
    const scale = Math.min(
      FIRST_FRAME.maxScale,
      Math.max(FIRST_FRAME.minScale, (width - FIRST_FRAME.margin * 2) / (right - box.left)),
    );
    this.workspace.setScale(scale);
    this.workspace.scroll(
      FIRST_FRAME.margin - box.left * scale,
      FIRST_FRAME.margin - box.top * scale,
    );
  }

  /**
   * Whether an event may have edited the program: not a change of view, selection or scroll, and not part of drawing.
   * @param event - A workspace event.
   * @returns Whether to print the program and compare it.
   */
  public editAfter(event: Blockly.Events.Abstract): boolean {
    return !event.isUiEvent && !this.loading;
  }

  /**
   * Marks the blocks that hold problems, while the blocks still stand for the text they were drawn from.
   * @param diagnostics - The problems, with offsets in that text.
   */
  public mark(diagnostics: readonly SourceDiagnostic[]): void {
    for (const id of this.marked) {
      this.workspace.getBlockById(id)?.setWarningText(null);
    }
    const { spans } = this;
    if (spans === undefined || this.gate.shown !== this.drawn) {
      this.marked = [];

      return;
    }
    const marked: string[] = [];
    for (const diagnostic of diagnostics) {
      const id = innermostSpan(spans, diagnostic.start);
      const block = id === undefined ? null : this.workspace.getBlockById(id);
      if (id !== undefined && block !== null) {
        block.setWarningText(diagnostic.message);
        marked.push(id);
      }
    }
    this.marked = marked;
  }
}

/**
 * The block view: the program as Blockly blocks, with a toolbox of the language's templates and the palette's names, undo and redo, zoom, search, comments on blocks, collapsing and keyboard navigation. Each edit is printed back through the block model and reported; a new `source` from outside is redrawn once it has settled, keeping the scroll position. Broken code is drawn as blocks too, with the blocks holding a problem marked.
 * @param props - The view's props.
 * @returns The view.
 */
export function BlocksView(props: BlocksViewProps): ReactElement {
  const { dark, diagnostics, entries, fileName, language, onEdit, source, visible } = props;
  const host = useRef<HTMLDivElement>(null);
  const session = useRef<BlocksSession | null>(null);
  const initial = useRef({ dark, fileName, language, source });
  const edit = useRef(onEdit);
  useEffect(() => {
    edit.current = onEdit;
  }, [onEdit]);

  useEffect(() => {
    const parent = host.current;
    if (parent === null) {
      return undefined;
    }
    const first = initial.current;
    const workspace = Blockly.inject(parent, {
      collapse: true,
      comments: true,
      // Blockly's images and cursors come from the app's own origin, which the service worker precaches; Blockly's default is its own site, which is out of reach offline.
      media: `${import.meta.env.BASE_URL}${BLOCKLY_MEDIA_DIRECTORY}`,
      move: { drag: true, scrollbars: true, wheel: false },
      renderer: "thrasos",
      sounds: false,
      theme: BLOCKS_THEMES[first.dark ? "dark" : "light"],
      toolbox: toolboxOf(first.language, []),
      // Blocks are deleted by dropping them on the toolbox or with the Delete key, and Undo brings them back; with no trashcan nothing of Blockly's own sits over the blocks.
      trashcan: false,
      // The zoom buttons are the view's own, in its tools beside undo and search, so none sits over the blocks.
      zoom: { controls: false, pinch: true, startScale: FIRST_FRAME.maxScale, wheel: true },
    });
    const search = new WorkspaceSearch(workspace);
    search.init();
    const current = new BlocksSession(workspace, search);
    session.current = current;
    current.redraw(first.source, first.language, first.fileName);
    current.frameOnce();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listener = (event: Blockly.Events.Abstract): void => {
      if (!current.editAfter(event)) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        // A move that changes no connection, a bump or a redraw prints the same text, which is no edit.
        const printed = current.gate.edited(programOf(workspace));
        if (printed !== undefined) {
          edit.current(printed);
        }
      }, EDIT_SETTLE_MS);
    };
    workspace.addChangeListener(listener);
    const resize = new ResizeObserver(() => {
      Blockly.svgResize(workspace);
      current.frameOnce();
    });
    resize.observe(parent);

    return () => {
      clearTimeout(timer);
      resize.disconnect();
      workspace.dispose();
      session.current = null;
    };
  }, []);

  useEffect(() => {
    const current = session.current;
    if (current?.gate.needsRedraw(source) !== true) {
      return undefined;
    }
    const timer = setTimeout(() => {
      current.redraw(source, language, fileName);
    }, REDRAW_SETTLE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [fileName, language, source]);

  useEffect(() => {
    session.current?.mark(diagnostics);
  }, [diagnostics, source]);

  useEffect(() => {
    session.current?.workspace.updateToolbox(toolboxOf(language, entries));
  }, [entries, language]);

  useEffect(() => {
    const theme = BLOCKS_THEMES[dark ? "dark" : "light"];
    session.current?.workspace.setTheme(theme);
  }, [dark]);

  useEffect(() => {
    const current = session.current;
    if (visible && current !== null) {
      Blockly.svgResize(current.workspace);
    }
  }, [visible]);

  const undo = (): void => {
    session.current?.workspace.undo(false);
  };
  const redo = (): void => {
    session.current?.workspace.undo(true);
  };
  const find = (): void => {
    session.current?.search.open();
  };
  const zoom = (steps: number): void => {
    session.current?.workspace.zoomCenter(steps);
  };
  const recentre = (): void => {
    session.current?.workspace.scrollCenter();
  };

  return (
    <div className={blocksView}>
      <div aria-label="Block tools" className={tools} role="toolbar">
        <Tooltip label="Undo">
          <ActionIcon aria-label="Undo" color="gray" onClick={undo} size="md">
            <IconArrowBackUp aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Redo">
          <ActionIcon aria-label="Redo" color="gray" onClick={redo} size="md">
            <IconArrowForwardUp aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Find a block">
          <ActionIcon aria-label="Find" color="gray" onClick={find} size="md">
            <IconSearch aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Zoom in">
          <ActionIcon
            aria-label="Zoom in"
            color="gray"
            onClick={() => {
              zoom(ZOOM_STEP);
            }}
            size="md"
          >
            <IconZoomIn aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Zoom out">
          <ActionIcon
            aria-label="Zoom out"
            color="gray"
            onClick={() => {
              zoom(-ZOOM_STEP);
            }}
            size="md"
          >
            <IconZoomOut aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Centre the blocks">
          <ActionIcon aria-label="Centre the blocks" color="gray" onClick={recentre} size="md">
            <IconFocusCentered aria-hidden size={ICON} />
          </ActionIcon>
        </Tooltip>
      </div>
      <div aria-label="Blocks" className={workspaceClass} ref={host} role="region" />
    </div>
  );
}
