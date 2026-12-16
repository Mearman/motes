import * as Blockly from "blockly/core";
import { FIRST_FRAME } from "../editor/framing.ts";
import { PHONE_BLOCKS_PX } from "../workbench/sizes.ts";
import { WrappingTextField } from "./wrapping-text-field.ts";

/** The name the block view's renderer is registered and injected under. */
export const RENDERER_NAME = "motes";

/** The widest a block on its own (a hat, or a block left loose) is drawn, in workspace units: the narrowest workspace the first frame fits, a phone's, less the frame's margin either side, at the least first-frame scale. A wider row breaks onto further lines, so the first screen fits at a scale at which every block reads. */
export const ROW_WIDTH = (PHONE_BLOCKS_PX - FIRST_FRAME.margin * 2) / FIRST_FRAME.minScale;

/** How many times a block is measured again, each time with its rows broken narrower by what the last measure overran, before it is taken not to fit: the estimate of what a block draws around its rows is close, so one more measure usually fits it. */
const FIT_TRIES = 3;

/** The width each block was last given to fit and the block it was given for, as its parent decides it: a block moved under another is given its width afresh. */
const GIVEN = new WeakMap<
  Blockly.BlockSvg,
  { readonly parent: Blockly.BlockSvg | null; readonly width: number }
>();

/**
 * The width a block's parent gives one of its inputs' children, or the block it is stacked on gives the next: the width the parent's rows break at less what the parent draws either side of a row, or less the indent of a slot of steps and the padding after it.
 * @param constants - The renderer's constants.
 * @param parent - The parent block.
 * @param child - A child of it.
 * @param wrapWidth - The width the parent's rows break at.
 * @returns The width the child fits in.
 */
function childWidth(
  constants: Blockly.zelos.ConstantProvider,
  parent: Blockly.BlockSvg,
  child: Blockly.BlockSvg,
  wrapWidth: number,
): number {
  if (parent.getNextBlock() === child) {
    return wrapWidth;
  }

  return parent.getInputWithBlock(child) instanceof Blockly.inputs.StatementInput
    ? statementWidth(constants, wrapWidth)
    : wrapWidth - rowInset(constants, parent);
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
 * The width a block fits in: what its parent last gave it, or, before its parent has, its parent's width less what the parent draws around it, up to {@link ROW_WIDTH} for a block on its own.
 * @param constants - The renderer's constants.
 * @param block - The block.
 * @returns The width in workspace units.
 */
function widthOf(constants: Blockly.zelos.ConstantProvider, block: Blockly.BlockSvg): number {
  const parent = block.getParent();
  const given = GIVEN.get(block);
  if (given?.parent === parent) {
    return given.width;
  }

  return parent === null
    ? ROW_WIDTH
    : childWidth(constants, parent, block, widthOf(constants, parent));
}

/**
 * Lays a block's fields and inputs out in rows as Blockly's renderer does, and also breaks a row before a field or an input that would take it past the width the block fits in, so a block of many fields or sockets reads down over several lines rather than across one. Each child is drawn again first where the width its row leaves it has changed, and a text field wraps its text to the row. The breaks are drawing only: the block, and so the document, is the same.
 */
class WrappingInfo extends Blockly.zelos.RenderInfo {
  private readonly wrapWidth: number;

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
        for (const field of input.fieldRow) {
          row.elements.push(new Blockly.blockRendering.Field(this.constants_, field, input));
        }
        this.addInput_(input, row);
        continue;
      }
      // A socket inside the row holds its block in the row, so the block must fit the row on its own.
      if (this.isInline) {
        this.fitChild(input, room);
      }
      const fields = input.fieldRow.map((field) => {
        if (field instanceof WrappingTextField) {
          field.wrapTo(room);
        }

        return new Blockly.blockRendering.Field(this.constants_, field, input);
      });
      const socket = this.socketWidth(input);
      const together = [...fields.map((field) => field.width), ...(socket === 0 ? [] : [socket])];
      const whole = together.reduce(
        (total, width, index) => total + width + (index > 0 ? MEDIUM_PADDING : 0),
        0,
      );
      // An input's words and its socket start a new row together where they fit one, so a socket keeps the words that name it.
      if (row.elements.length > 0 && used + gap() + whole > room) {
        breakRow();
      }
      for (const field of fields) {
        if (row.elements.length > 0 && used + gap() + field.width > room) {
          breakRow();
        }
        used += gap() + field.width;
        row.elements.push(field);
      }
      if (socket > 0 && row.elements.length > 0 && used + gap() + socket > room) {
        breakRow();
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
   * Draws an input's child again where the width it may take has changed, so the block that holds it fits its row.
   * @param input - The input.
   * @param width - The width the child may take.
   */
  private fitChild(input: Blockly.Input, width: number): void {
    const child = input.connection?.targetBlock();
    if (child instanceof Blockly.BlockSvg) {
      this.wrapping.fit(child, this.block_, width);
    }
  }
}

/**
 * Zelos's constants with a value block's rounded or pointed ends no wider than a one-row block's, however many rows it takes: zelos widens them with the block's height, so a block broken onto several rows would cost every block around it width again at each level it is nested.
 */
class WrappingConstants extends Blockly.zelos.ConstantProvider {
  public constructor() {
    super();
    this.MAX_DYNAMIC_CONNECTION_SHAPE_WIDTH = this.MIN_BLOCK_HEIGHT / 2;
  }
}

/**
 * Blockly's Scratch-like renderer, with rows that break past the width a block fits in: a hat or a loose block fits {@link ROW_WIDTH}, and each block inside fits what its parent leaves it.
 */
class WrappingRenderer extends Blockly.zelos.Renderer {
  /**
   * Draws a block to fit its width: measures it with its rows broken at that width, and while it still overruns, breaks them narrower by the overrun, drawing the first that fits; where none does, it is drawn as broken at its width, so a part that cannot break (a word wider than the row) costs no more breaks elsewhere. The block stacked under it is fitted to the same width first.
   * @param block - The block.
   */
  public override render(block: Blockly.BlockSvg): void {
    const constants = this.getConstants();
    const width = widthOf(constants, block);
    const next = block.getNextBlock();
    if (next instanceof Blockly.BlockSvg) {
      this.fit(next, block, width);
    }
    let info = this.measured(block, width);
    let wrapWidth = width;
    for (let tries = 0; tries < FIT_TRIES && info.widthWithChildren > width; tries++) {
      wrapWidth -= info.widthWithChildren - width;
      info = this.measured(block, wrapWidth);
    }
    // Each measure fits the children and wraps the text fields to its own rows, so a block that fits at no narrower width is measured again at its own.
    const drawn =
      info.widthWithChildren > width && wrapWidth !== width ? this.measured(block, width) : info;
    this.makeDrawer_(block, drawn).draw();
  }

  /**
   * Draws a child again where the width its parent gives it differs from the one it was drawn for: narrower where it overruns that width and could still break, wider where an earlier, narrower measure of the parent broke it more than its final one needs.
   * @param child - The child.
   * @param parent - The block it is in or stacked under.
   * @param width - The width it may take, in workspace units.
   */
  public fit(child: Blockly.BlockSvg, parent: Blockly.BlockSvg, width: number): void {
    const drawnFor = widthOf(this.getConstants(), child);
    const overruns = child.getHeightWidth().width > width;
    if (overruns ? drawnFor <= width : drawnFor >= width) {
      return;
    }
    GIVEN.set(child, { parent, width });
    // As Blockly draws a block: the blocks in its inputs and under it are moved to where the new drawing puts their connections.
    child.renderEfficiently();
  }

  protected override makeConstants_(): Blockly.zelos.ConstantProvider {
    return new WrappingConstants();
  }

  protected override makeRenderInfo_(block: Blockly.BlockSvg): Blockly.zelos.RenderInfo {
    return new WrappingInfo(this, block, widthOf(this.getConstants(), block));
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
