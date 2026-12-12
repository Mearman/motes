import { PositionedMinimap } from "@blockly/workspace-minimap";
import * as Blockly from "blockly/core";

/** The corner radius of the frame drawn around the visible part of the workspace, in minimap pixels, as the plugin draws it. */
const FRAME_RADIUS = 6;
/** The events after which the visible part of the primary workspace, or its content, may have moved. */
const MOVES = new Set<string>([
  Blockly.Events.VIEWPORT_CHANGE,
  Blockly.Events.BLOCK_CHANGE,
  Blockly.Events.BLOCK_CREATE,
  Blockly.Events.BLOCK_DELETE,
  Blockly.Events.BLOCK_DRAG,
  Blockly.Events.BLOCK_MOVE,
  Blockly.Events.VAR_RENAME,
]);

/** Where the frame goes on the minimap, in minimap pixels. */
interface Frame {
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

/**
 * Places the frame showing the primary workspace's visible part on the minimap, or nothing when either workspace has no drawn content to measure against.
 * @param primary - The workspace being edited.
 * @param minimap - The minimap's own workspace, mirroring the primary.
 * @returns The frame, or `undefined` when there is nothing to frame yet.
 */
export function frameOf(
  primary: Blockly.WorkspaceSvg,
  minimap: Blockly.WorkspaceSvg,
): Frame | undefined {
  const primaryMetrics = primary.getMetricsManager();
  const minimapMetrics = minimap.getMetricsManager();
  const view = primaryMetrics.getViewMetrics(true);
  const content = primaryMetrics.getContentMetrics(true);
  const minimapContent = minimapMetrics.getContentMetrics();
  const minimapUnits = minimapMetrics.getContentMetrics(true);
  // The minimap's content is empty while the blocks just mirrored into it are not yet drawn, and the primary's is empty before it holds any blocks: the scale between them is then undefined.
  if (content.width === 0 || minimapUnits.width === 0) {
    return undefined;
  }
  const scale = minimapContent.width / minimapUnits.width;
  const svg = minimapMetrics.getSvgMetrics();

  return {
    height: view.height * scale,
    left: (view.left - content.left) * scale + (svg.width - minimapContent.width) / 2,
    top: (view.top - content.top) * scale + (svg.height - minimapContent.height) / 2,
    width: view.width * scale,
  };
}

/** The frame on the minimap around the part of the primary workspace in view, redrawn once the minimap has drawn what it mirrors. */
class ViewFrame {
  private readonly group: SVGElement;

  private readonly rect: SVGElement;

  private readonly onChange = (event: Blockly.Events.Abstract): void => {
    if (MOVES.has(event.type)) {
      this.schedule();
    }
  };

  private readonly onResize = (): void => {
    this.schedule();
  };

  private live = true;

  /**
   * Draws the frame on the minimap and follows the primary workspace.
   * @param primary - The workspace being edited.
   * @param minimap - The minimap's own workspace.
   */
  constructor(
    private readonly primary: Blockly.WorkspaceSvg,
    private readonly minimap: Blockly.WorkspaceSvg,
  ) {
    const id = `motesViewFrame${primary.id}`;
    this.group = Blockly.utils.dom.createSvgElement(
      Blockly.utils.Svg.G,
      { class: "blockly-focus-region" },
      null,
    );
    const mask = Blockly.utils.dom.createSvgElement(
      new Blockly.utils.Svg("mask"),
      { id },
      this.group,
    );
    Blockly.utils.dom.createSvgElement(
      Blockly.utils.Svg.RECT,
      { height: "100%", mask: `url(#${id})`, width: "100%", x: 0, y: 0 },
      this.group,
    );
    Blockly.utils.dom.createSvgElement(
      Blockly.utils.Svg.RECT,
      { fill: "white", height: "100%", width: "100%", x: 0, y: 0 },
      mask,
    );
    this.rect = Blockly.utils.dom.createSvgElement(
      Blockly.utils.Svg.RECT,
      { fill: "black", height: 0, rx: FRAME_RADIUS, ry: FRAME_RADIUS, width: 0, x: 0, y: 0 },
      mask,
    );
    const svg = minimap.getParentSvg();
    svg.insertBefore(this.group, svg.firstChild);
    primary.addChangeListener(this.onChange);
    window.addEventListener("resize", this.onResize);
    this.schedule();
  }

  /** Removes the frame and stops following the primary workspace. */
  dispose(): void {
    this.live = false;
    this.primary.removeChangeListener(this.onChange);
    window.removeEventListener("resize", this.onResize);
    Blockly.utils.dom.removeNode(this.group);
  }

  /** Redraws the frame once queued renders have finished, after the minimap has drawn and fitted what it mirrored from the same event. */
  private schedule(): void {
    void Blockly.renderManagement.finishQueuedRenders().then(() => {
      if (!this.live) {
        return;
      }
      const frame = frameOf(this.primary, this.minimap);
      if (frame === undefined) {
        return;
      }
      this.rect.setAttribute("transform", `translate(${String(frame.left)},${String(frame.top)})`);
      this.rect.setAttribute("width", String(frame.width));
      this.rect.setAttribute("height", String(frame.height));
    });
  }
}

/** The minimap's size in pixels: its width, its least height, and the most of the workspace's height it takes, so the zoom controls below it stay clear. */
const MINIMAP = { maxShareOfHeight: 0.55, minHeight: 48, width: 88 } as const;

/**
 * The plugin's positioned minimap with its own frame around the part of the workspace in view. The plugin's frame measures the minimap in the same event that mirrors blocks into it, before they are drawn, divides zero by zero and writes `NaN` into the frame's size and position; this frame waits for the minimap to draw and draws nothing while there is no content to measure against.
 */
export class ViewMinimap extends PositionedMinimap {
  private frame: ViewFrame | undefined;

  /**
   * Sizes the minimap to the program's shape, as an editor's minimap is a strip beside the code: a fixed width, and the height the program's proportions give it, within bounds. The plugin's own size is a fixed landscape box, into which a long program, a tall column of blocks, fits only as a line a pixel wide.
   */
  override setSize(): void {
    const { viewHeight } = this.primaryWorkspace.getMetrics();
    const content = this.primaryWorkspace.getBlocksBoundingBox();
    const contentWidth = content.right - content.left;
    const contentHeight = content.bottom - content.top;
    const tallest = Math.max(MINIMAP.minHeight, viewHeight * MINIMAP.maxShareOfHeight);
    this.width = MINIMAP.width;
    this.height =
      contentWidth <= 0 || contentHeight <= 0
        ? MINIMAP.minHeight
        : Math.min(
            tallest,
            Math.max(MINIMAP.minHeight, (MINIMAP.width * contentHeight) / contentWidth),
          );
  }

  /**
   * Places and sizes the minimap, then fits its workspace to its new box: the plugin fits the mirrored blocks only as they are mirrored, to the box it had then, so once the box takes the program's shape the blocks would be drawn for the old box and fall outside the new one.
   * @param metrics - The primary workspace's metrics.
   * @param savedPositions - Where the workspace's other positioned parts are.
   */
  override position(
    metrics: Blockly.MetricsManager.UiMetrics,
    savedPositions: readonly Blockly.utils.Rect[],
  ): void {
    super.position(metrics, [...savedPositions]);
    const minimap = this.minimapWorkspace;
    if (minimap !== null) {
      Blockly.svgResize(minimap);
      void Blockly.renderManagement.finishQueuedRenders().then(() => {
        minimap.zoomToFit();
      });
    }
  }

  /** Draws this minimap's frame in place of the plugin's. */
  override enableFocusRegion(): void {
    if (this.frame === undefined && this.minimapWorkspace !== null) {
      this.frame = new ViewFrame(this.primaryWorkspace, this.minimapWorkspace);
    }
  }

  /** Removes the frame. */
  override disableFocusRegion(): void {
    this.frame?.dispose();
    this.frame = undefined;
  }

  /**
   * Draws the minimap in a theme, as the workspace it mirrors is drawn, so it follows the colour scheme.
   * @param theme - The theme.
   */
  setTheme(theme: Blockly.Theme): void {
    this.minimapWorkspace?.setTheme(theme);
  }

  /**
   * Whether the frame is drawn.
   * @returns True while the frame is drawn.
   */
  override isFocusEnabled(): boolean {
    return this.frame !== undefined;
  }
}
