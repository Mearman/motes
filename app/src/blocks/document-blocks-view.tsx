import { WorkspaceSearch } from "@blockly/plugin-workspace-search";
import { checkDocument } from "@mearman/motes/document";
import type { CheckResult, Diagnostic, DocumentPath, MotesDocument } from "@mearman/motes/document";
import * as Blockly from "blockly/core";
import * as English from "blockly/msg/en";
import { ActionIcon, Button, Progress, Text, Tooltip } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import IconArrowBackUp from "@tabler/icons-react/icons/IconArrowBackUp";
import IconArrowForwardUp from "@tabler/icons-react/icons/IconArrowForwardUp";
import IconCategory from "@tabler/icons-react/icons/IconCategory";
import IconFocusCentered from "@tabler/icons-react/icons/IconFocusCentered";
import IconSearch from "@tabler/icons-react/icons/IconSearch";
import IconZoomIn from "@tabler/icons-react/icons/IconZoomIn";
import IconZoomOut from "@tabler/icons-react/icons/IconZoomOut";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { BLOCKLY_MEDIA_DIRECTORY } from "../offline/paths.ts";
import { percentDone } from "../percent-done.ts";
import { BLOCKS_THEMES } from "../theme/blockly-theme.ts";
import {
  blocksView,
  drawing as drawingClass,
  drawingRest,
  drawingRestBar,
  drawingRestWords,
  moreToRight,
  tools,
  workspace as workspaceClass,
  workspaceFrame,
} from "../editor/editor.css.ts";
import { FIRST_FRAME, firstScreenBottom, frameFirstScreen } from "../editor/framing.ts";
import type { BlockTarget } from "../document-editor/reveal.ts";
import { NARROW_QUERY } from "../workbench/layout.tsx";
import { PHONE_BLOCKS_PX, TOOLBOX_PX } from "../workbench/sizes.ts";
import { hatKey } from "./convert.ts";
import { EditGate } from "./edit-gate.ts";
import { HAT_ORDER, LAYOUT_GAP } from "./hat-order.ts";
import { holdInView } from "./hold-in-view.ts";
import { markedBlock } from "./marks.ts";
import { correctMenuItems } from "./menu-roles.ts";
import { blockExtra, setPlaced } from "./definitions.ts";
import type { Position } from "./plan.ts";
import { registerRenderer, RENDERER_NAME } from "./renderer.ts";
import { documentToolbox } from "./toolbox.ts";
import { registerToolboxInflater } from "./toolbox-inflater.ts";
import { SteppedDrawing } from "./stepped-drawing.ts";
import { readWorkspace, updateDocument } from "./workspace.ts";

/** An edit made in the blocks: what the workspace now holds, the path of each block in it, and what checking it found. */
export interface BlocksEdit {
  /** The document the blocks read back as, which may be invalid. */
  readonly draft: unknown;
  /** The path of the node each block stands for, by block id. */
  readonly paths: ReadonlyMap<string, DocumentPath>;
  /** The draft checked: the document when it is valid, the findings when it is not. */
  readonly result: CheckResult;
}

/** Something said of a node of the document, marked on the block that shows it. */
type Finding = Pick<Diagnostic, "message" | "path">;

/** The props of the block view of a document. */
export interface DocumentBlocksViewProps {
  /** The document the view draws. A new document is drawn once it differs from what the view last drew or reported. */
  readonly document: MotesDocument;
  /** Called after each edit the user makes in the blocks, never for a change of `document`. */
  readonly onEdit: (edit: BlocksEdit) => void;
  /** Findings to mark on the blocks they fall in, by their paths. */
  readonly diagnostics: readonly Finding[];
  /** Called with the path of the block the user selects, and with undefined when it is put down; never for `linked`. A view shown on its own has no other to tell, and leaves it out. */
  readonly onSelect?: (path: DocumentPath | undefined) => void;
  /** The path of what is selected in another view, whose block is outlined and scrolled to; undefined outlines none. */
  readonly linked?: DocumentPath | undefined;
  /** A node whose block to scroll to, once the blocks are drawn and on screen and again for each new object; the user is not taken away from blocks being worked on unless they asked. */
  readonly reveal?: BlockTarget | undefined;
  /** Whether the view is drawn in the dark scheme; a change swaps the theme in place, keeping the blocks and the undo history. */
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

/** How long a burst of block events must settle before the workspace is read back, in milliseconds. */
const EDIT_SETTLE_MS = 120;
/** The least and greatest scales the zoom reaches. */
const SCALE_RANGE = { max: 2, min: 0.4 } as const;
/** How much one press of a zoom button scales the workspace, as Blockly's own zoom controls do. */
const ZOOM_STEP = 1;
const ICON = 16;
/** How far the blocks may pass the view's right edge before the view cues that there is more to scroll to, in pixels. */
const CUE_TOLERANCE_PX = 1;

function keyOf(block: Blockly.Block): string | undefined {
  const fields = Object.fromEntries(
    block.inputList.flatMap((input) =>
      input.fieldRow.flatMap((field) =>
        field.name === undefined ? [] : [[field.name, field.getValue()]],
      ),
    ),
  );

  return hatKey(block.type, fields, blockExtra(block).tier);
}

/**
 * Lays out the hats the document gives no position for, in one column by their drawn sizes, and records where every hat now is, so only a hat the user moves is written to the document's `ui`.
 * @param workspace - A drawn workspace.
 */
function layOut(workspace: Blockly.WorkspaceSvg): void {
  const tops = workspace.getTopBlocks(true);
  const model = tops.find((block) => block.type === "motes_model");
  if (model === undefined) {
    return;
  }
  const given = blockExtra(model).layout?.ui ?? {};
  let top = LAYOUT_GAP;
  for (const types of HAT_ORDER) {
    for (const block of tops.filter((candidate) => types.includes(candidate.type))) {
      const key = keyOf(block);
      if (key !== undefined && given[key] === undefined) {
        const { x, y } = block.getRelativeToSurfaceXY();
        // A hat drawn in its place stays there: moving it nowhere would sort every connection of the workspace.
        if (x !== LAYOUT_GAP || y !== top) {
          block.moveBy(LAYOUT_GAP - x, top - y);
        }
        // Blockly saves a position in whole units, so the layout keeps to them and a hat left where it was put reads back as not moved.
        top += Math.ceil(block.getHeightWidth().height) + LAYOUT_GAP;
      }
    }
  }
  const placed: Record<string, Position> = {};
  for (const block of tops) {
    const key = keyOf(block);
    if (key !== undefined) {
      const { x, y } = block.getRelativeToSurfaceXY();
      placed[key] = { x, y };
    }
  }
  setPlaced(model, placed);
}

/**
 * Whether the workspace holds blocks past its right edge, which a reader scrolls to.
 * @param workspace - A drawn workspace.
 * @returns Whether the blocks' right edge is beyond the view's, by more than a pixel for rounding.
 */
function blocksPastRight(workspace: Blockly.WorkspaceSvg): boolean {
  const { contentLeft, contentWidth, viewLeft, viewWidth } = workspace
    .getMetricsManager()
    .getMetrics();

  return contentLeft + contentWidth > viewLeft + viewWidth + CUE_TOLERANCE_PX;
}

/**
 * The block that has the keyboard, or whose field has it.
 * @param workspace - The workspace.
 * @returns The block's id, or undefined when the keyboard is elsewhere.
 */
function focusedBlock(workspace: Blockly.WorkspaceSvg): string | undefined {
  const node = Blockly.getFocusManager().getFocusedNode();
  const block = node instanceof Blockly.Field ? node.getSourceBlock() : node;

  return block instanceof Blockly.BlockSvg && block.workspace === workspace ? block.id : undefined;
}

/** What a button of the block tools does. */
type ToolAction = "centre" | "find" | "redo" | "undo" | "zoomIn" | "zoomOut";

/** The block tools, in the order the toolbar shows them. */
const TOOLS: readonly {
  readonly action: ToolAction;
  readonly Icon: typeof IconSearch;
  readonly label: string;
}[] = [
  { Icon: IconArrowBackUp, action: "undo", label: "Undo" },
  { Icon: IconArrowForwardUp, action: "redo", label: "Redo" },
  { Icon: IconSearch, action: "find", label: "Find a block" },
  { Icon: IconZoomIn, action: "zoomIn", label: "Zoom in" },
  { Icon: IconZoomOut, action: "zoomOut", label: "Zoom out" },
  { Icon: IconFocusCentered, action: "centre", label: "Centre the blocks" },
];

/** What each tool does to a drawn workspace. */
const TOOL_ACTIONS: Readonly<Record<ToolAction, (session: DocumentSession) => void>> = {
  centre: (session) => {
    session.complete();
    session.hold(() => {
      session.workspace.scrollCenter();
    });
  },
  find: (session) => {
    session.complete();
    session.search.open();
  },
  redo: (session) => {
    session.workspace.undo(true);
  },
  undo: (session) => {
    session.workspace.undo(false);
  },
  zoomIn: (session) => {
    session.workspace.zoomCenter(ZOOM_STEP);
  },
  zoomOut: (session) => {
    session.workspace.zoomCenter(-ZOOM_STEP);
  },
};

/** The width of the bar that shows the share of the hats drawn above the words that say so, in pixels. A bar that only fills, never animates, costs the draw nothing: a spinner or a pulsing skeleton repaints every frame of a draw that blocks the page. */
const BAR_WIDTH_PX = 160;
/** What the workspace says while its blocks are drawn. */
const DRAWING_WORDS = "Drawing the blocks";

/** What a reader does first to work on the blocks, wherever in the workspace: a press, a key or bringing the focus there. Scrolling and zooming by wheel only look. */
const FIRST_ACTS = ["focusin", "keydown", "pointerdown"] as const;

/** How far a document drawn in steps has got: the hats drawn of all its hats, and whether those of the first screen are shown while the rest are drawn. */
interface DrawProgress {
  readonly done: number;
  readonly shown: boolean;
  readonly total: number;
}

/** The longest the draw waits for the browser to paint between two hats, in milliseconds: a hidden tab never paints, and the draw must go on there. */
const PAINT_WAIT_MS = 100;
/** How long a step must have run, in milliseconds, for the draw to let the browser paint before the next: a shorter step leaves the progress shown too briefly to read, and the wait would only slow the draw. */
const PAINT_AFTER_STEP_MS = 50;

/**
 * Calls a function after the browser has had the chance to paint, so what the last step changed (the progress shown) is on screen before the next, long, step blocks the page.
 * @param next - What to call.
 * @returns A function that cancels the call.
 */
function afterPaint(next: () => void): () => void {
  const pending: {
    frame?: number;
    inner?: ReturnType<typeof setTimeout>;
    limit?: ReturnType<typeof setTimeout>;
  } = {};
  const cancel = (): void => {
    if (pending.frame !== undefined) {
      cancelAnimationFrame(pending.frame);
    }
    clearTimeout(pending.inner);
    clearTimeout(pending.limit);
  };
  const run = (): void => {
    cancel();
    next();
  };
  pending.limit = setTimeout(run, PAINT_WAIT_MS);
  pending.frame = requestAnimationFrame(() => {
    pending.inner = setTimeout(run);
  });

  return cancel;
}

/** A drawn workspace and what it stands for: the document it last drew or reported, the path of each block, and the blocks it marked. */
class DocumentSession {
  public readonly workspace: Blockly.WorkspaceSvg;

  /** The element the workspace is drawn in, which says how far a document drawn in steps has got: `data-drawing` is "true" for exactly as long as it is hidden and takes no input, until the hats of the first screen are drawn; "rest" while the hats below them are drawn; and "false" once the workspace is whole, so a check that reads the blocks waits for "false" and does not take the page's load for the blocks being drawn. */
  private readonly host: HTMLElement;

  /** The document being drawn in steps, and what is drawn of it; undefined once it is whole. */
  private pending:
    { readonly document: MotesDocument; readonly drawing: SteppedDrawing } | undefined;

  /** Cancels the next step of a document being drawn in steps, if one is waiting. */
  private cancelStep: (() => void) | undefined;

  /** Called with how far a document drawn in steps has got after each hat, and with `undefined` once it is whole or dropped. */
  public onProgress: ((progress: DrawProgress | undefined) => void) | undefined;

  /** Called before the blocks are framed, to settle what is beside them, which the frame is fitted to. */
  public onFraming: (() => void) | undefined;

  /** The findings last given, marked again once a document drawn in steps is whole. */
  private diagnostics: readonly Finding[] = [];

  public readonly search: WorkspaceSearch;

  public paths: ReadonlyMap<string, DocumentPath> = new Map();

  public readonly gate: EditGate;

  /** The document the workspace shows, the last drawn or read back as valid, which a change from outside is drawn against. */
  private shown: MotesDocument | undefined;

  public loading = false;

  /** Whether the blocks have been framed, which waits until the workspace has a size: a view drawn hidden has none. */
  public framed = false;

  private marked: readonly string[] = [];

  /** The path of what is selected in another view, whose block is outlined, again after the block is drawn afresh. */
  private linked: DocumentPath | undefined;

  /** What to bring into view, until it is: once the blocks are drawn, framed and on screen. */
  private revealing: BlockTarget | undefined;

  /** Whether that block is still to be scrolled to, as {@link revealing} is. */
  private linkWaits = false;

  /** The block outlined for it. */
  private outlined: SVGGElement | undefined;

  /** The outline of the block looked at while Blockly does not select it. */
  private putDown: SVGGElement | undefined;

  /** The id of the block the reader last selected or was last taken to, which zooming keeps in view. */
  private attended: string | undefined;

  public constructor(
    workspace: Blockly.WorkspaceSvg,
    search: WorkspaceSearch,
    document: MotesDocument,
    host: HTMLElement,
  ) {
    this.workspace = workspace;
    this.search = search;
    this.gate = new EditGate(document);
    this.host = host;
    // The zoom buttons, the wheel and a pinch all scale the workspace through this method, and Blockly tells of it only later, when what was in view before is no longer known.
    const zoom = workspace.zoom.bind(workspace);
    this.workspace.zoom = (x, y, amount) => {
      this.hold(() => {
        zoom(x, y, amount);
      });
    };
  }

  /**
   * Moves or scales the view, keeping in it the blocks in question that it shows: first the block being worked on, then the one last selected, outlined for another view or scrolled to, then those marked with a finding, the last found first: where a model stopped, the step that failed comes after the rule it is in.
   * @param move - What moves or scales the view.
   */
  public hold(move: () => void): void {
    const ids = [focusedBlock(this.workspace), this.attended, ...this.marked.toReversed()];
    holdInView(
      this.workspace,
      ids.flatMap((id) => {
        const block = id === undefined ? null : this.workspace.getBlockById(id);

        return block === null ? [] : [block];
      }),
      move,
    );
  }

  /**
   * Notes the block selected. One that Blockly no longer selects stays the block looked at, and outlined as it was, until the reader selects another or puts it down ({@link putDownBlock}): Blockly lets go of it as soon as the keyboard goes elsewhere on the page or a finger of a pinch lands beside it.
   * @param id - The block selected, or undefined when one is put down.
   */
  public selected(id: string | undefined): void {
    delete this.putDown?.dataset.putDown;
    this.putDown = undefined;
    if (id !== undefined) {
      this.attended = id;
    } else if (this.attended !== undefined) {
      this.putDown = this.workspace.getBlockById(this.attended)?.getSvgRoot();
      if (this.putDown !== undefined) {
        this.putDown.dataset.putDown = "true";
      }
    }
  }

  /** Puts down the block looked at, as the reader does by pressing the empty workspace. */
  public putDownBlock(): void {
    this.attended = undefined;
    this.selected(undefined);
  }

  /**
   * Draws a document, laying out its hats. The first document, or one that arrives before the first screen of another is shown, is drawn a hat at a time with a pause between, so a large one does not hold the page; a later one changes only the hats that differ, at once.
   * @param document - The document.
   */
  public draw(document: MotesDocument): void {
    if (!this.hidden) {
      this.complete();
    }
    if (this.shown === undefined) {
      this.drawInSteps(document);

      return;
    }
    this.loading = true;
    try {
      updateDocument(this.workspace, this.shown, document);
      this.finish();
    } finally {
      this.loading = false;
    }
    this.shown = document;
    this.gate.drew(document);
  }

  /** Stops a document being drawn in steps, as the view goes away. */
  public stop(): void {
    this.cancelStep?.();
    this.cancelStep = undefined;
    this.pending = undefined;
    this.onProgress?.(undefined);
  }

  /**
   * Draws the hats still to be drawn at once, before the reader works on the blocks or asks for something of all of them: an edit read back from part of a document would drop the rest from it, and a list of its names, the order of its rules and a search are of every hat.
   */
  public complete(): void {
    const { pending } = this;
    if (pending === undefined) {
      return;
    }
    this.cancelStep?.();
    while (!pending.drawing.whole) {
      pending.drawing.step();
    }
    this.completed(pending.document);
  }

  /** @returns Whether the workspace is hidden, until the hats of the first screen are drawn. */
  private get hidden(): boolean {
    return this.host.dataset.drawing === "true";
  }

  /**
   * Draws a document a hat at a time, hidden and taking no input until the hats of the first screen are drawn, so no hat is seen to come or move there; those below follow while the reader reads. A drawing in progress is dropped for it.
   * @param document - The document.
   */
  private drawInSteps(document: MotesDocument): void {
    this.stop();
    this.loading = true;
    this.framed = false;
    this.host.inert = true;
    this.host.style.visibility = "hidden";
    this.host.dataset.drawing = "true";
    const drawing = new SteppedDrawing(this.workspace, document);
    this.pending = { document, drawing };
    const progress = (): void => {
      this.onProgress?.({ done: drawing.done, shown: !this.hidden, total: drawing.total });
    };
    progress();
    // Reporting progress and framing flush React, which commits whatever else is pending: a window resized meanwhile can take this view down in the middle of a step, and a dropped drawing must not be drawn into the workspace it disposed.
    const dropped = (): boolean => this.pending?.drawing !== drawing;
    const run = (): void => {
      const started = performance.now();
      drawing.step();
      if (drawing.whole) {
        // React takes the progress away in a task after this one, so until then it says that every hat is drawn, not all but the last.
        progress();
        if (dropped()) {
          return;
        }
        this.completed(document);

        return;
      }
      if (this.hidden && this.firstScreenDrawn(drawing)) {
        this.show();
      }
      progress();
      if (dropped()) {
        return;
      }
      this.cancelStep =
        performance.now() - started > PAINT_AFTER_STEP_MS
          ? afterPaint(run)
          : (() => {
              const timer = setTimeout(run);

              return () => {
                clearTimeout(timer);
              };
            })();
    };
    // The first step waits too: the progress is on screen before the first hat, which can take seconds, blocks the page.
    this.cancelStep = afterPaint(run);
  }

  /**
   * Whether what the reader opens on is drawn: the first screen, unless a block elsewhere waits to be brought into view, whose place is known once every hat is drawn.
   * @param drawing - The drawing in progress.
   * @returns False too while the workspace has no size, as nothing shows there.
   */
  private firstScreenDrawn(drawing: SteppedDrawing): boolean {
    const bottom = firstScreenBottom(this.workspace);

    return (
      this.revealing === undefined &&
      !this.linkWaits &&
      bottom !== undefined &&
      drawing.reaches(bottom)
    );
  }

  /** Shows the workspace, framed, and lets it take input. */
  private show(): void {
    this.host.inert = false;
    this.host.style.visibility = "";
    this.host.dataset.drawing = "rest";
    this.frame();
  }

  /** Frames the blocks if they are shown and have not been: a view drawn in a box with no size is framed once it has one. */
  public frame(): void {
    if (!this.framed && !this.hidden) {
      this.onFraming?.();
      this.framed = frameFirstScreen(this.workspace);
    }
  }

  /**
   * Takes a document drawn in steps as drawn, once its last hat is.
   * @param document - The document.
   */
  private completed(document: MotesDocument): void {
    this.cancelStep = undefined;
    this.pending = undefined;
    this.onProgress?.(undefined);
    this.workspace.clearUndo();
    this.finish();
    this.loading = false;
    this.shown = document;
    this.gate.drew(document);
    this.mark(this.diagnostics);
    if (this.hidden) {
      this.show();
    }
    this.host.dataset.drawing = "false";
    this.frame();
    this.link(this.linked);
    this.revealWaiting();
    // Names the document the workspace has drawn, so a check that opens another model waits for this one's blocks and not the previous model's, which stay on the page until the route changes.
    this.host.dataset.document = document.name;
    this.host.dataset.ready = "true";
  }

  /** Lays out the hats of a drawn document and reads the path of each block, none of which is an edit to undo. */
  private finish(): void {
    const recording = Blockly.Events.getRecordUndo();
    Blockly.Events.setRecordUndo(false);
    try {
      layOut(this.workspace);
      this.paths = readWorkspace(this.workspace).paths;
    } finally {
      Blockly.Events.setRecordUndo(recording);
    }
  }

  /**
   * Reads the workspace back after an edit.
   * @returns The edit, or undefined when the workspace reads back as the document already seen.
   */
  public edited(): BlocksEdit | undefined {
    const { draft, paths } = readWorkspace(this.workspace);
    this.paths = paths;
    const result = checkDocument(draft);
    if (result.ok) {
      this.shown = result.document;
    }

    return this.gate.report(result) ? { draft, paths, result } : undefined;
  }

  /**
   * Marks each finding on the block it falls in.
   * @param diagnostics - The findings.
   */
  public mark(diagnostics: readonly Finding[]): void {
    this.diagnostics = diagnostics;
    for (const id of this.marked) {
      this.workspace.getBlockById(id)?.setWarningText(null);
    }
    const messages = new Map<string, string[]>();
    for (const diagnostic of diagnostics) {
      const id = markedBlock(this.workspace, this.paths, diagnostic.path)?.id;
      if (id !== undefined) {
        messages.set(id, [...(messages.get(id) ?? []), diagnostic.message]);
      }
    }
    for (const [id, lines] of messages) {
      this.workspace.getBlockById(id)?.setWarningText(lines.join("\n"));
    }
    this.marked = [...messages.keys()];
  }

  /**
   * Scrolls to the block that shows a node of the document, as soon as the blocks are drawn and on screen.
   * @param target - The node, or undefined to give up on the last one.
   */
  public reveal(target: BlockTarget | undefined): void {
    this.revealing = target;
    this.revealWaiting();
  }

  /** Scrolls to what waits to be brought into view, once it can be: where the model stopped before what is selected in another view. Blocks being worked on are not scrolled away from unless the user asked. */
  public revealWaiting(): void {
    const { linked, linkWaits, revealing } = this;
    const target = linkWaits && linked !== undefined ? { asked: true, path: linked } : undefined;
    const next = revealing ?? target;
    if (
      next === undefined ||
      this.loading ||
      !this.framed ||
      this.workspace.getMetricsManager().getViewMetrics().width <= 0
    ) {
      return;
    }
    this.revealing = undefined;
    this.linkWaits = false;
    if (!next.asked && this.host.contains(this.host.ownerDocument.activeElement)) {
      return;
    }
    const block = markedBlock(this.workspace, this.paths, next.path);
    if (block instanceof Blockly.BlockSvg) {
      this.attended = block.id;
      // A block marked with a finding is drawn again on the next frame, taller by the row of the mark's icon, and would then reach past the edge it was scrolled to.
      Blockly.renderManagement.triggerQueuedRenders(this.workspace);
      this.workspace.scrollBoundsIntoView(block.getBoundingRectangleWithoutChildren());
    }
  }

  /**
   * Outlines the block that shows what is selected in another view and scrolls to it, without selecting it: a selection would take the keyboard focus from the view being typed in.
   * @param path - What is selected, or undefined to outline nothing.
   */
  public link(path: DocumentPath | undefined): void {
    this.linked = path;
    delete this.outlined?.dataset.linked;
    this.outlined = undefined;
    // A document drawn in steps outlines its block once it is whole.
    const block =
      path === undefined || this.loading
        ? undefined
        : markedBlock(this.workspace, this.paths, path);
    if (block instanceof Blockly.BlockSvg) {
      this.outlined = block.getSvgRoot();
      this.outlined.dataset.linked = "true";
    }
    this.linkWaits = path !== undefined;
    this.revealWaiting();
  }
}

/**
 * The block view of a document: its model, setup, rules, routines and outputs as Scratch-style blocks on a Blockly workspace, with the toolbox of the block language by category, undo and redo, zoom, search, comments on blocks and keyboard navigation. Each edit is read back into a document and reported with what checking it found; the document stays the source of truth, so a new `document` from outside is drawn afresh unless it is the one the view last reported. Findings are marked on the blocks they fall in, and the block of what is selected in another view is outlined.
 * @param props - The view's props.
 * @returns The view.
 */
export function DocumentBlocksView(props: DocumentBlocksViewProps): ReactElement {
  const { dark, diagnostics, document, linked, onEdit, onSelect, reveal, visible } = props;
  const host = useRef<HTMLDivElement>(null);
  const session = useRef<DocumentSession | null>(null);
  const initial = useRef({ dark, document });
  const edit = useRef(onEdit);
  const [more, setMore] = useState(false);
  const [progress, setProgress] = useState<DrawProgress | undefined>(undefined);
  // The toolbox of categories takes a third of a phone's width, so a phone, and a view the page gives no more than a phone's blocks beside the toolbox, has the workspace alone until the button brings the categories in; a wider view shows them.
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const [roomy, setRoomy] = useState(true);
  const [asked, setAsked] = useState<boolean>();
  const categories = asked ?? (!narrow && roomy);
  const select = useRef(onSelect);
  useEffect(() => {
    edit.current = onEdit;
    select.current = onSelect;
  }, [onEdit, onSelect]);

  useEffect(() => {
    const parent = host.current;
    if (parent === null) {
      return undefined;
    }
    const first = initial.current;
    registerRenderer();
    registerToolboxInflater();
    const workspace = Blockly.inject(parent, {
      comments: true,
      // A document holds one projection, and a second hat would be dropped on reading back.
      maxInstances: { motes_projection: 1 },
      // Blockly's images and cursors come from the app's own origin, which the service worker precaches; Blockly's default is its own site, which is out of reach offline.
      media: `${import.meta.env.BASE_URL}${BLOCKLY_MEDIA_DIRECTORY}`,
      // The wheel scrolls, and zooms while Control or Command is held, which a trackpad's pinch is sent as.
      move: { drag: true, scrollbars: true, wheel: true },
      renderer: RENDERER_NAME,
      sounds: false,
      theme: BLOCKS_THEMES[first.dark ? "dark" : "light"],
      toolbox: documentToolbox(),
      // Blocks are deleted by dropping them on the toolbox or with the Delete key, and Undo brings them back.
      trashcan: false,
      zoom: {
        controls: false,
        maxScale: SCALE_RANGE.max,
        minScale: SCALE_RANGE.min,
        pinch: true,
        startScale: FIRST_FRAME.maxScale,
        wheel: true,
      },
    });
    const leaveMenus = correctMenuItems();
    const search = new WorkspaceSearch(workspace);
    search.init();
    const current = new DocumentSession(workspace, search, first.document, parent);
    session.current = current;
    current.onProgress = (next) => {
      // A step that draws a hat holds the page for longer than React's own turn takes to come, which would leave the count a hat behind what is drawn.
      if (next !== undefined && next.done > 0) {
        flushSync(() => {
          setProgress(next);
        });
      } else {
        setProgress(next);
      }
    };
    // The toolbox is shown or put away for the room the view has, which a view that is hidden does not have yet. The first hats can be drawn before the browser first tells the observer below of the view's size, so the frame asks for it as well.
    const settle = (): void => {
      if (parent.clientWidth > 0) {
        flushSync(() => {
          setRoomy(parent.clientWidth >= TOOLBOX_PX + PHONE_BLOCKS_PX);
        });
      }
      Blockly.svgResize(workspace);
    };
    current.onFraming = settle;
    current.draw(first.document);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listener = (event: Blockly.Events.Abstract): void => {
      if (event.isUiEvent || current.loading) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        // A document drawn in steps since the edit replaced what it changed.
        if (current.loading) {
          return;
        }
        const made = current.edited();
        if (made !== undefined) {
          edit.current(made);
        }
      }, EDIT_SETTLE_MS);
    };
    workspace.addChangeListener(listener);
    const chosen = (event: Blockly.Events.Abstract): void => {
      if (event instanceof Blockly.Events.Selected) {
        const id = event.newElementId;
        current.selected(id);
        select.current?.(id === undefined ? undefined : current.paths.get(id));
      } else if (
        event instanceof Blockly.Events.Click &&
        event.targetType === Blockly.Events.ClickTarget.WORKSPACE
      ) {
        current.putDownBlock();
      }
    };
    workspace.addChangeListener(chosen);
    const cue = (): void => {
      setMore(blocksPastRight(workspace));
    };
    // Scrolling, zooming and editing each change what lies past the edge, and so does a new size.
    workspace.addChangeListener(cue);
    cue();
    // Answered in the next frame, not in the observer's callback: `settle` flushes React, which commits whatever else the resize set pending (the editor dropping to one view), and a layout changed while the observer delivers is what WebKit reports as a ResizeObserver loop.
    let resized: number | undefined;
    const resize = new ResizeObserver(() => {
      resized ??= requestAnimationFrame(() => {
        resized = undefined;
        settle();
        current.frame();
        current.revealWaiting();
        cue();
      });
    });
    resize.observe(parent);
    const complete = (): void => {
      current.complete();
    };
    // Heard on the way down, so the blocks are whole before Blockly acts on what the reader did.
    for (const act of FIRST_ACTS) {
      parent.addEventListener(act, complete, { capture: true });
    }

    return () => {
      for (const act of FIRST_ACTS) {
        parent.removeEventListener(act, complete, { capture: true });
      }
      delete parent.dataset.document;
      delete parent.dataset.ready;
      delete parent.dataset.drawing;
      clearTimeout(timer);
      current.stop();
      resize.disconnect();
      if (resized !== undefined) {
        cancelAnimationFrame(resized);
      }
      leaveMenus();
      workspace.dispose();
      session.current = null;
    };
  }, []);

  useEffect(() => {
    const current = session.current;
    if (current?.gate.differs(document) === true) {
      current.draw(document);
    }
  }, [document]);

  useEffect(() => {
    session.current?.mark(diagnostics);
  }, [diagnostics, document]);

  useEffect(() => {
    session.current?.reveal(reveal);
  }, [reveal]);

  useEffect(() => {
    session.current?.link(linked);
  }, [document, linked]);

  useEffect(() => {
    session.current?.workspace.setTheme(BLOCKS_THEMES[dark ? "dark" : "light"]);
  }, [dark]);

  useEffect(() => {
    session.current?.workspace.getToolbox()?.setVisible(categories);
  }, [categories]);

  useEffect(() => {
    const current = session.current;
    if (visible && current !== null) {
      Blockly.svgResize(current.workspace);
    }
  }, [visible]);

  const act = useCallback((action: ToolAction): void => {
    const current = session.current;
    if (current !== null) {
      TOOL_ACTIONS[action](current);
    }
  }, []);

  return (
    <div className={blocksView}>
      <div
        aria-label="Block tools"
        className={tools}
        // The pointer leaves the keyboard's focus on the block being worked on, which Blockly keeps selected only while it has it.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        role="toolbar"
      >
        <Tooltip label="Block categories">
          <Button
            aria-pressed={categories}
            color="gray"
            leftSection={<IconCategory aria-hidden size={ICON} />}
            onClick={() => {
              setAsked(!categories);
            }}
            size="compact-sm"
            variant={categories ? "light" : "subtle"}
          >
            Toolbox
          </Button>
        </Tooltip>
        {TOOLS.map(({ Icon, action, label }) => (
          <Tooltip key={action} label={label}>
            <ActionIcon
              aria-label={label}
              color="gray"
              onClick={() => {
                act(action);
              }}
              size="md"
              variant="subtle"
            >
              <Icon aria-hidden size={ICON} />
            </ActionIcon>
          </Tooltip>
        ))}
      </div>
      <div className={workspaceFrame}>
        {/* Named apart from the pane that frames it, which is the region "Blocks": two landmarks of one role and name cannot be told apart. */}
        <div aria-label="Block workspace" className={workspaceClass} ref={host} role="region" />
        {progress === undefined ? undefined : (
          <div className={progress.shown ? drawingRest : drawingClass}>
            <Progress
              aria-hidden
              size="sm"
              value={percentDone(progress.done, progress.total)}
              {...(progress.shown
                ? { className: drawingRestBar, radius: 0, w: "100%" }
                : { w: BAR_WIDTH_PX })}
            />
            {/* Said once: a count in it would be read out again at every hat. */}
            <Text className={progress.shown ? drawingRestWords : undefined} role="status" size="sm">
              {DRAWING_WORDS}
            </Text>
            {progress.shown ? undefined : (
              <Text aria-hidden c="dimmed" size="xs">
                {`${String(progress.done)} of ${String(progress.total)}`}
              </Text>
            )}
          </div>
        )}
        {more ? <div aria-hidden className={moreToRight} data-cue="right" /> : undefined}
      </div>
    </div>
  );
}
