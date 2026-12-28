import * as Blockly from "blockly/core";
import { FIRST_FRAME } from "../editor/framing.ts";
import { PHONE_BLOCKS_PX } from "../workbench/sizes.ts";
import { shownFields } from "./shown-fields.ts";
import { WrappingTextField } from "./wrapping-text-field.ts";

/** The name the block view's renderer is registered and injected under. */
export const RENDERER_NAME = "motes";

/** The widest a block on its own (a hat, or a block left loose) is drawn, in workspace units: the narrowest workspace the first frame fits, a phone's, less the frame's margin either side, at the least first-frame scale. A wider row breaks onto further lines, so the first screen fits at a scale at which every block reads. */
export const ROW_WIDTH = (PHONE_BLOCKS_PX - FIRST_FRAME.margin * 2) / FIRST_FRAME.minScale;

/** How many times a block is measured again, each time with its rows broken narrower by what the last measure overran, before it is taken not to fit: the estimate of what a block draws around its rows is close, so one more measure usually fits it. */
const FIT_TRIES = 3;

/** The layouts each block has been given since Blockly last rendered it, as it does after any change to the block or to a block inside it: any width a layout fits and comes out the same at is laid out from it rather than measured again. */
const LAYOUTS = new WeakMap<Blockly.BlockSvg, Layout[]>();

/** The measure each block was last measured with, which its text fields are wrapped to. */
const MEASURED = new WeakMap<Blockly.BlockSvg, WrappingInfo>();

/** The layout each block's outline was last drawn from. */
const DRAWN = new WeakMap<Blockly.BlockSvg, Layout>();

/**
 * A block's layout at a width: the measure that fits it, and the layouts of the blocks in it and under it that the measure was taken around.
 */
class Layout {
  /** Whether a row broke, or a text field or a block inside wrapped, for want of width: a layout with nothing broken comes out the same at any width it fits. */
  public readonly constrained: boolean;

  private measure: WrappingInfo;

  private inside: ReadonlyMap<Blockly.BlockSvg, Layout>;

  /**
   * @param width - The width the block was laid out to fit, in workspace units.
   * @param wrapWidth - The width its rows broke at, at most `width`.
   * @param info - The measure.
   * @param below - The layout of the block stacked under it, if any.
   */
  public constructor(
    public readonly width: number,
    public readonly wrapWidth: number,
    info: WrappingInfo,
    private readonly below: readonly (readonly [Blockly.BlockSvg, Layout])[],
  ) {
    this.constrained = info.constrained;
    this.measure = info;
    this.inside = new Map([...below, ...info.laid]);
  }

  /** @returns The measure. */
  public get info(): WrappingInfo {
    return this.measure;
  }

  /** @returns The layouts of the blocks in the block and under it, by block. */
  public get children(): ReadonlyMap<Blockly.BlockSvg, Layout> {
    return this.inside;
  }

  /**
   * Whether the layout serves a width: the width it was laid out for; or one it fits that is no wider, or any it fits where nothing in it broke for want of width, as laying it out there would come out the same; or one it overruns that is no narrower than the width it was laid out for, where a part that cannot break (a word wider than the row) overruns it either way.
   * @param width - The width, in workspace units.
   * @returns True where the layout is the block's layout at that width.
   */
  public serves(width: number): boolean {
    const drawn = this.measure.widthWithChildren;

    return (
      width === this.width ||
      (drawn <= width ? width <= this.width || !this.constrained : this.width <= width)
    );
  }

  /**
   * Takes a fresh measure of the same layout, measured at its wrap width, so the block's text fields are wrapped to it again.
   * @param info - The measure.
   */
  public remeasured(info: WrappingInfo): void {
    this.measure = info;
    this.inside = new Map([...this.below, ...info.laid]);
  }
}

/**
 * The width the blocks in a slot of steps fit in: the block's width less the slot's indent and the padding after it.
 * @param constants - The renderer's constants.
 * @param wrapWidth - The width the block's rows break at.
 * @returns The width in workspace units.
 */
function statementWidth(constants: Blockly.zelos.ConstantProvider, wrapWidth: number): number {
  return wrapWidth - constants.STATEMENT_INPUT_PADDING_LEFT - constants.MEDIUM_PADDING;
}

/**
 * What a block draws either side of its rows' contents, in workspace units: its rounded or pointed ends if it is a value, which {@link WrappingConstants} keeps to a one-row block's width however many rows it takes, else the padding either side.
 * @param constants - The renderer's constants.
 * @param block - The block.
 * @returns The width either side together.
 */
function rowInset(constants: Blockly.zelos.ConstantProvider, block: Blockly.BlockSvg): number {
  const output = block.outputConnection;
  if (output === null) {
    return constants.MEDIUM_PADDING * 2;
  }
  const shape = constants.shapeFor(output);
  const end =
    typeof shape.width === "number" ? shape.width : shape.width(constants.MIN_BLOCK_HEIGHT);

  return end * 2;
}

/**
 * Lays a block's fields and inputs out in rows as Blockly's renderer does, and also breaks a row before a field or an input that would take it past the width the block fits in, so a block of many fields or sockets reads down over several lines rather than across one. Each child is laid out first to the width its row leaves it, and a text field wraps its text to the row. The breaks are drawing only: the block, and so the document, is the same.
 */
class WrappingInfo extends Blockly.zelos.RenderInfo {
  /** Whether a row broke, or a text field or a block inside wrapped, for want of width: a block laid out with nothing broken lays out the same at any width it fits. */
  public constrained = false;

  /** Whether a part of the block is wider than the row it is in on its own (a word longer than the row, or a block inside that overruns the width it was given), so breaking the rows narrower cannot fit the block. */
  public unbreakable = false;

  /** The layout each block in an input was given as this measure was taken. */
  public readonly laid = new Map<Blockly.BlockSvg, Layout>();

  /** The width the block's rows break at, in workspace units. */
  public readonly wrapWidth: number;

  private readonly wrapping: WrappingRenderer;

  /**
   * @param renderer - The renderer.
   * @param block - The block.
   * @param wrapWidth - The width the block's rows break at, in workspace units.
   */
  public constructor(renderer: WrappingRenderer, block: Blockly.BlockSvg, wrapWidth: number) {
    super(renderer, block);
    this.wrapping = renderer;
    this.wrapWidth = wrapWidth;
  }

  protected override createRows_(): void {
    this.populateTopRow_();
    this.rows.push(this.topRow);
    let row = this.newRow();
    for (const icon of this.block_.getIcons()) {
      if (!this.isCollapsed || icon.isShownWhenCollapsed()) {
        row.elements.push(new Blockly.blockRendering.Icon(this.constants_, icon));
      }
    }
    const { MEDIUM_PADDING } = this.constants_;
    // The width a row's contents may take, and how much of it the current row takes, its gaps included.
    const room = this.wrapWidth - rowInset(this.constants_, this.block_);
    let used = row.elements.reduce((total, element) => total + element.width + MEDIUM_PADDING, 0);
    const breakRow = (): void => {
      this.rows.push(row);
      row = this.newRow();
      used = 0;
    };
    // A row broken because the next part would overrun it.
    const breakForWidth = (): void => {
      this.constrained = true;
      breakRow();
    };
    const gap = (): number => (row.elements.length > 0 ? MEDIUM_PADDING : 0);
    let last: Blockly.Input | undefined;
    for (const input of this.block_.inputList) {
      if (!input.isVisible()) {
        continue;
      }
      if (last !== undefined && this.shouldStartNewRow_(input, last)) {
        breakRow();
      }
      last = input;
      if (input instanceof Blockly.inputs.StatementInput) {
        this.fitChild(input, statementWidth(this.constants_, this.wrapWidth));
        for (const field of shownFields(input)) {
          row.elements.push(new Blockly.blockRendering.Field(this.constants_, field, input));
        }
        this.addInput_(input, row);
        continue;
      }
      // A socket inside the row holds its block in the row, so the block must fit the row on its own.
      if (this.isInline) {
        this.fitChild(input, room);
      }
      const fields = shownFields(input).map((field) => {
        if (field instanceof WrappingTextField) {
          field.wrapTo(room);
        }
        const measured = new Blockly.blockRendering.Field(this.constants_, field, input);
        if (field instanceof WrappingTextField && field.wraps) {
          this.constrained = true;
        }

        return measured;
      });
      const socket = this.socketWidth(input);
      const together = [...fields.map((field) => field.width), ...(socket === 0 ? [] : [socket])];
      const whole = together.reduce(
        (total, width, index) => total + width + (index > 0 ? MEDIUM_PADDING : 0),
        0,
      );
      // An input's words and its socket start a new row together where they fit one, so a socket keeps the words that name it.
      if (row.elements.length > 0 && used + gap() + whole > room) {
        breakForWidth();
      }
      for (const field of fields) {
        if (row.elements.length > 0 && used + gap() + field.width > room) {
          breakForWidth();
        }
        if (field.width > room) {
          this.unbreakable = true;
        }
        used += gap() + field.width;
        row.elements.push(field);
      }
      if (socket > 0 && row.elements.length > 0 && used + gap() + socket > room) {
        breakForWidth();
      }
      // A socket outside the block holds its block past the row's end, so that block fits what the row leaves.
      if (!this.isInline && input.connection !== null) {
        this.fitChild(input, room - used - gap());
      }
      used += gap() + this.socketWidth(input);
      this.addInput_(input, row);
    }
    if (this.isCollapsed) {
      row.hasJaggedEdge = true;
      row.elements.push(new Blockly.blockRendering.JaggedEdge(this.constants_));
    }
    if (row.elements.length > 0 || row.hasDummyInput) {
      this.rows.push(row);
    }
    this.populateBottomRow_();
    this.rows.push(this.bottomRow);
  }

  /**
   * Starts a row of inputs.
   * @returns The row.
   */
  private newRow(): Blockly.blockRendering.InputRow {
    const row = new Blockly.blockRendering.InputRow(this.constants_);
    this.inputRows.push(row);

    return row;
  }

  /**
   * The width a value input takes in a row: the block it holds, or an empty socket; nothing for an input that takes no block or holds its block past the row's end.
   * @param input - The input.
   * @returns The width in workspace units.
   */
  private socketWidth(input: Blockly.Input): number {
    if (!(input instanceof Blockly.inputs.ValueInput) || !this.isInline) {
      return 0;
    }
    const child = input.connection?.targetBlock();

    return child instanceof Blockly.BlockSvg
      ? child.getHeightWidth().width
      : this.constants_.EMPTY_INLINE_INPUT_PADDING;
  }

  /**
   * Lays an input's child out to the width it may take, so the block that holds it is measured around the child as it will be drawn.
   * @param input - The input.
   * @param width - The width the child may take.
   */
  private fitChild(input: Blockly.Input, width: number): void {
    const child = input.connection?.targetBlock();
    if (child instanceof Blockly.BlockSvg) {
      const layout = this.wrapping.lay(child, width);
      this.laid.set(child, layout);
      if (layout.constrained) {
        this.constrained = true;
      }
      if (layout.info.widthWithChildren > width) {
        this.unbreakable = true;
      }
    }
  }
}

/**
 * Zelos's constants with a value block's rounded or pointed ends no wider than a one-row block's, however many rows it takes: zelos widens them with the block's height, so a block broken onto several rows would cost every block around it width again at each level it is nested. A field's list of choices is on the scheme's own surface, as the editor's menus are, and not on the block's colour, so one set of colours reads in all of them.
 */
class WrappingConstants extends Blockly.zelos.ConstantProvider {
  public constructor() {
    super();
    this.MAX_DYNAMIC_CONNECTION_SHAPE_WIDTH = this.MIN_BLOCK_HEIGHT / 2;
    this.FIELD_DROPDOWN_COLOURED_DIV = false;
  }
}

/** Zelos's drawer, which can also record a measure's size on its block without drawing it, and hides the connection points of the toolbox's blocks from assistive technology. */
class WrappingDrawer extends Blockly.zelos.Drawer {
  /**
   * Draws the outline of a connection point, which a reader moves to in the workspace. In the toolbox only whole blocks are chosen, each an option of the category's list, and a list holds nothing but its options, so a point drawn there is left out of what assistive technology reads.
   * @param measurable - The connection.
   * @returns The outline, or `undefined` for a connection that has none.
   */
  public override drawConnectionHighlightPath(
    measurable: Blockly.blockRendering.Connection,
  ): SVGElement | undefined {
    const outline = super.drawConnectionHighlightPath(measurable);
    if (outline !== undefined && this.block_.isInFlyout) {
      Blockly.utils.aria.setState(outline, Blockly.utils.aria.State.HIDDEN, true);
    }

    return outline;
  }

  /** Records the measure's size on the block, as drawing it does. */
  public recordSize(): void {
    this.recordSizeOnBlock_();
  }
}

/**
 * Blockly's Scratch-like renderer, with rows that break past the width a block fits in: a hat or a loose block fits {@link ROW_WIDTH}, and each block inside fits what its parent leaves it. Fitting lays blocks out without drawing them, so a block is measured as often as the blocks around it try widths but drawn once from the layout it ends with.
 */
class WrappingRenderer extends Blockly.zelos.Renderer {
  /**
   * Draws a block to fit its width, as Blockly renders a block after a change to it or to a block inside it: the block's layouts are measured afresh. A block in another is left to the block at the top of its stack, which Blockly renders after it in the same pass (it queues a block's parents up to the top with it), and which lays out every block in it from the top, at the widths they end with, then draws each whose layout it was not last drawn from, once.
   * @param block - The block.
   */
  public override render(block: Blockly.BlockSvg): void {
    LAYOUTS.delete(block);
    if (block.getParent() !== null) {
      return;
    }
    this.drawLaidOut(block, this.layOut(block, ROW_WIDTH));
  }

  /**
   * Lays a block in another, or stacked under another, out to the width that one gives it, from a layout it has been given that serves the width where it has one, and gives the block that layout's size.
   * @param child - The block.
   * @param width - The width it may take, in workspace units.
   * @returns Its layout.
   */
  public lay(child: Blockly.BlockSvg, width: number): Layout {
    const served = LAYOUTS.get(child)?.find((layout) => layout.serves(width));
    if (served === undefined) {
      return this.layOut(child, width);
    }
    this.takeSize(child, served);

    return served;
  }

  protected override makeConstants_(): Blockly.zelos.ConstantProvider {
    return new WrappingConstants();
  }

  /**
   * Lays a block out to fit a width without drawing it: measures it with its rows broken at that width, and while it still overruns, breaks them narrower by the overrun, keeping the first that fits; where none does, or a part of it cannot break to fit (a word wider than the row, or a block inside that overruns its own width), it is laid out as broken at its width, so that part costs no more breaks elsewhere. The block stacked under it is laid out to the same width first. The block takes the layout's size, as drawing it would give it, so the block it is in is measured around it.
   * @param block - The block.
   * @param width - The width, in workspace units.
   * @returns Its layout.
   */
  private layOut(block: Blockly.BlockSvg, width: number): Layout {
    const next = block.getNextBlock();
    const below = next instanceof Blockly.BlockSvg ? [[next, this.lay(next, width)] as const] : [];
    let info = this.measured(block, width);
    for (
      let tries = 0;
      tries < FIT_TRIES && info.widthWithChildren > width && !info.unbreakable;
      tries++
    ) {
      info = this.measured(block, info.wrapWidth - (info.widthWithChildren - width));
    }
    // Each measure lays out the children and wraps the text fields to its own rows, so a block that fits at no narrower width is measured again at its own.
    const kept =
      info.widthWithChildren > width && info.wrapWidth !== width
        ? this.measured(block, width)
        : info;
    const layout = new Layout(width, kept.wrapWidth, kept, below);
    LAYOUTS.set(block, [...(LAYOUTS.get(block) ?? []), layout]);
    this.takeSize(block, layout);

    return layout;
  }

  /**
   * Gives a block, and the blocks stacked under it, the size of a layout, as drawing it records its size, so a block measured around them reads the size they will be drawn at.
   * @param block - The block.
   * @param layout - Its layout.
   */
  private takeSize(block: Blockly.BlockSvg, layout: Layout): void {
    new WrappingDrawer(block, layout.info).recordSize();
    const next = block.getNextBlock();
    const below = next === null ? undefined : layout.children.get(next);
    if (next !== null && below !== undefined) {
      this.takeSize(next, below);
    }
  }

  /**
   * Draws a block's outline from a layout where it was last drawn from another, first measuring the block again where its text fields were last wrapped to another, then each block in it and under it from the layout this one was measured around, moving the blocks in any it draws to their new connections as Blockly does after drawing a block.
   * @param block - The block.
   * @param layout - Its layout.
   * @returns Whether the block's outline was drawn.
   */
  private drawLaidOut(block: Blockly.BlockSvg, layout: Layout): boolean {
    if (MEASURED.get(block) !== layout.info) {
      layout.remeasured(this.measured(block, layout.wrapWidth));
    }
    const draws = DRAWN.get(block) !== layout;
    if (draws) {
      new WrappingDrawer(block, layout.info).draw();
      DRAWN.set(block, layout);
    }
    for (const [child, laid] of layout.children) {
      if (this.drawLaidOut(child, laid)) {
        child.tightenChildrenEfficiently();
      }
    }

    return draws;
  }

  /**
   * Measures a block with its rows broken at a width.
   * @param block - The block.
   * @param wrapWidth - The width.
   * @returns The measured layout.
   */
  private measured(block: Blockly.BlockSvg, wrapWidth: number): WrappingInfo {
    const info = new WrappingInfo(this, block, wrapWidth);
    info.measure();
    MEASURED.set(block, info);

    return info;
  }
}

let registered = false;

/** Registers the renderer under {@link RENDERER_NAME}. Registering again does nothing. */
export function registerRenderer(): void {
  if (registered) {
    return;
  }
  registered = true;
  Blockly.blockRendering.register(RENDERER_NAME, WrappingRenderer);
}
