import * as Blockly from "blockly/core";
import { BLOCK_CATALOGUE } from "@mearman/motes/document";
import { categoryHatStyle, categoryStyle } from "../theme/block-categories.ts";
import { shadowOf } from "./convert.ts";
import { unused } from "./fresh-names.ts";
import { ListButton } from "./list-button.ts";
import { NamedDropdown, NamedNumber } from "./named-fields.ts";
import { NameField } from "./names.ts";
import { showWhile } from "./shown-fields.ts";
import { WrappingTextField } from "./wrapping-text-field.ts";
import {
  hasKind,
  OUTPUTS_SPEC,
  planBlock,
  routineParamNames,
  SETTING_FIELD,
  SETTING_SPECS,
  settingOptions,
  STATEMENT_CHECK,
  VALUE_OUTPUT,
  CONDITION_CHECK,
} from "./plan.ts";
import type { BlockExtra, FieldPlan, InputPlan } from "./plan.ts";
import { BLOCK_SPECS, SPECS_BY_TYPE } from "./specs.ts";
import type { BlockSpec, Member } from "./spec-types.ts";

/** The extra state of each block of the language, kept beside Blockly's own block. */
const EXTRAS = new WeakMap<Blockly.Block, BlockExtra>();

/** The hats a workspace always has one of, which are neither in the toolbox nor deletable. */
const FIXED_HATS: ReadonlySet<string> = new Set(["motes_model", "motes_outputs", "motes_setup"]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCounts(value: unknown): value is Readonly<Record<string, number>> {
  return isRecord(value) && Object.values(value).every((count) => typeof count === "number");
}

function isWords(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((word) => typeof word === "string");
}

/**
 * The extra state a block was saved with, keeping only what this language writes.
 * @param state - The saved extra state.
 * @returns The extra state.
 */
function extraOf(state: unknown): BlockExtra {
  if (!isRecord(state)) {
    return {};
  }
  const { counts, layout, order, present, tier, trivia } = state;
  const placed = isRecord(layout) ? layout.placed : undefined;

  return {
    ...(isCounts(counts) ? { counts } : {}),
    ...(isRecord(layout) && isRecord(placed) ? { layout: positionsLayout(layout, placed) } : {}),
    ...(typeof order === "number" ? { order } : {}),
    ...(isWords(present) ? { present } : {}),
    ...(typeof tier === "string" ? { tier } : {}),
    ...(trivia === undefined ? {} : { trivia }),
  };
}

function positionsLayout(
  layout: Readonly<Record<string, unknown>>,
  placed: Readonly<Record<string, unknown>>,
): NonNullable<BlockExtra["layout"]> {
  const positions = (
    value: Readonly<Record<string, unknown>>,
  ): Record<string, { x: number; y: number }> =>
    Object.fromEntries(
      Object.entries(value).flatMap(([key, entry]) =>
        isRecord(entry) && typeof entry.x === "number" && typeof entry.y === "number"
          ? [[key, { x: entry.x, y: entry.y }]]
          : [],
      ),
    );
  const { ui } = layout;

  return { placed: positions(placed), ...(isRecord(ui) ? { ui: positions(ui) } : {}) };
}

/**
 * The extra state of a block of the language.
 * @param block - The block.
 * @returns Its extra state.
 */
export function blockExtra(block: Blockly.Block): BlockExtra {
  return EXTRAS.get(block) ?? {};
}

/**
 * Replaces the record of where the hats were drawn, which the view sets once it has measured them; it is not an edit, so it fires no event.
 * @param model - The model hat.
 * @param placed - Where each hat now is, by its key.
 */
export function setPlaced(
  model: Blockly.Block,
  placed: Readonly<Record<string, { readonly x: number; readonly y: number }>>,
): void {
  const extra = blockExtra(model);
  EXTRAS.set(model, { ...extra, layout: { ...extra.layout, placed } });
}

function makeField(plan: FieldPlan): Blockly.Field {
  switch (plan.field) {
    case "label": {
      return new Blockly.FieldLabel(plan.text);
    }
    case "text": {
      return new WrappingTextField();
    }
    case "number": {
      return new NamedNumber();
    }
    case "names": {
      return new NameField(plan.of, plan.optional);
    }
    case "dropdown": {
      return new NamedDropdown(
        plan.options.map(([label, value]): Blockly.MenuOption => [label, value]),
      );
    }
    default: {
      throw new Error(`Unknown field ${JSON.stringify(plan satisfies never)}`);
    }
  }
}

/**
 * Puts the buttons of a list in the input that heads it: one that adds an item, and one that takes the last away while there is one to take.
 * @param block - The block.
 * @param input - The input.
 * @param spec - The block's spec.
 * @param key - The list member.
 */
function addListButtons(
  block: Blockly.Block,
  input: Blockly.Input,
  spec: BlockSpec,
  key: string,
): void {
  const member = spec.members[key];
  const resize = member === undefined ? undefined : resizable(key, member);
  if (member === undefined || resize === undefined) {
    throw new Error(`${spec.type} has no list ${key}`);
  }
  const less = new ListButton(false, resize.remove, () => {
    resizeList(block, spec, key, -1);
  });
  showWhile(less, () => listLength(block, key, resize) > resize.least);
  input
    .appendField(
      new ListButton(true, resize.add, () => {
        resizeList(block, spec, key, 1);
      }),
    )
    .appendField(less);
}

function buildInput(block: Blockly.Block, spec: BlockSpec, plan: InputPlan): void {
  let input: Blockly.Input;
  if (plan.input === "value") {
    input = block
      .appendValueInput(plan.name)
      .setCheck(plan.check === null ? null : [...plan.check]);
  } else if (plan.input === "statement") {
    input = block
      .appendStatementInput(plan.name)
      .setCheck(plan.check === null ? null : [...plan.check]);
  } else if (plan.input === "endRow") {
    input = block.appendEndRowInput(plan.name);
  } else {
    input = block.appendDummyInput(plan.name);
  }
  for (const planned of plan.fields) {
    const field = makeField(planned);
    input.appendField(field, "name" in planned ? planned.name : undefined);
    const type = "kindOf" in planned ? planned.kindOf : undefined;
    if (type !== undefined) {
      showWhile(field, () => hasKind(block.getFieldValue(type)));
    }
  }
  if (plan.list !== undefined) {
    addListButtons(block, input, spec, plan.list);
  }
}

/**
 * Gives a block the inputs its extra state plans, adding the ones it lacks in their place and removing the ones it no longer has, so the blocks in the inputs it keeps stay where they are.
 * @param block - The block.
 * @param spec - Its spec.
 * @param extra - Its extra state.
 */
function reconcile(block: Blockly.Block, spec: BlockSpec, extra: BlockExtra): void {
  const plans = planBlock(spec, extra);
  const wanted = new Set(plans.map((plan) => plan.name));
  for (const input of [...block.inputList]) {
    if (!wanted.has(input.name)) {
      block.removeInput(input.name);
    }
  }
  plans.forEach((plan, index) => {
    if (block.getInput(plan.name) !== null) {
      return;
    }
    buildInput(block, spec, plan);
    const following = plans.slice(index + 1).find((later) => block.getInput(later.name) !== null);
    block.moveInputBefore(plan.name, following?.name ?? null);
  });
}

/**
 * Fills every empty value socket of a block with its shadow, as a block made by a change of its extra state gets new sockets with nothing in them.
 * @param block - The block.
 * @param spec - Its spec.
 */
function fillSockets(block: Blockly.Block, spec: BlockSpec): void {
  for (const input of block.inputList) {
    const { connection } = input;
    if (input.type === Blockly.inputs.inputTypes.VALUE && connection?.targetBlock() === null) {
      connection.setShadowState(shadowOf(spec, input.name));
    }
  }
}

/**
 * Changes a block's extra state as one undoable step: its inputs follow the new state and new sockets get their shadows.
 * @param block - The block.
 * @param spec - Its spec.
 * @param change - The new extra state from the old.
 */
function mutate(
  block: Blockly.Block,
  spec: BlockSpec,
  change: (extra: BlockExtra) => BlockExtra,
): void {
  const before = blockExtra(block);
  const after = change(before);
  // A change that is part of a larger one is undone with it.
  const outer = Blockly.Events.getGroup();
  if (outer === "") {
    Blockly.Events.setGroup(true);
  }
  try {
    EXTRAS.set(block, after);
    reconcile(block, spec, after);
    fillSockets(block, spec);
    Blockly.Events.fire(
      new (Blockly.Events.get(Blockly.Events.BLOCK_CHANGE))(
        block,
        "mutation",
        null,
        JSON.stringify(before),
        JSON.stringify(after),
      ),
    );
  } finally {
    Blockly.Events.setGroup(outer);
  }
  if (block instanceof Blockly.BlockSvg) {
    void block.queueRender();
  }
}

/** The words a context menu offers for growing and shrinking a member that has a variable number of parts. */
interface Resize {
  readonly add: string;
  readonly least: number;
  readonly remove: string;
  readonly start: number;
}

function resizable(key: string, member: Member): Resize | undefined {
  switch (member.m) {
    case "values": {
      return {
        add: `Add an item to ${key}`,
        least: member.least,
        remove: `Remove the last item of ${key}`,
        start: member.start,
      };
    }
    case "clauses": {
      return {
        add: "Add an else if branch",
        least: 1,
        remove: "Remove the last else if branch",
        start: 1,
      };
    }
    case "fieldValues": {
      return { add: "Add a field to set", least: 0, remove: "Remove the last field", start: 0 };
    }
    case "bodies": {
      return { add: "Add a body", least: 1, remove: "Remove the last body", start: 0 };
    }
    case "ledgers": {
      return { add: "Add a ledger", least: 0, remove: "Remove the last ledger", start: 0 };
    }
    case "fieldReporters": {
      return {
        add: "Add a field elsewhere",
        least: 0,
        remove: "Remove the last field elsewhere",
        start: 0,
      };
    }
    case "choiceValues": {
      return { add: "Add a choice", least: 1, remove: "Remove the last choice", start: 0 };
    }
    case "agentHeading": {
      return {
        add: "Add a field to point along",
        least: 0,
        remove: "Remove the last field to point along",
        start: 0,
      };
    }
    case "routineParams": {
      return {
        add: "Add a parameter",
        least: 0,
        remove: "Remove the last parameter",
        start: 0,
      };
    }
    case "agentColour":
    case "agentSize":
    case "body":
    case "choiceValue":
    case "const":
    case "fieldRef":
    case "flag":
    case "mark":
    case "name":
    case "number":
    case "option":
    case "range":
    case "routineResult":
    case "setting":
    case "stack":
    case "text":
    case "value": {
      return undefined;
    }
  }

  return undefined;
}

/**
 * How many items a list of a block has.
 * @param block - The block.
 * @param key - The list member.
 * @param resize - How the list grows and shrinks.
 * @returns The count.
 */
function listLength(block: Blockly.Block, key: string, resize: Resize): number {
  return blockExtra(block).counts?.[key] ?? resize.start;
}

/** The name of a routine's new parameter, numbered from the second. */
const NEW_PARAMETER = "input";

/**
 * Adds items to the end of a list of a block, or takes them from it, as one step to undo. A routine's new parameter is given a name no other of its parameters has.
 * @param block - The block.
 * @param spec - Its spec.
 * @param key - The list member.
 * @param by - How many items to add, or to take away when negative.
 */
function resizeList(block: Blockly.Block, spec: BlockSpec, key: string, by: number): void {
  const member = spec.members[key];
  const resize = member === undefined ? undefined : resizable(key, member);
  if (member === undefined || resize === undefined) {
    throw new Error(`${spec.type} has no list ${key}`);
  }
  const before = listLength(block, key, resize);
  const after = Math.max(resize.least, before + by);
  Blockly.Events.setGroup(true);
  try {
    mutate(block, spec, (old) => ({ ...old, counts: { ...old.counts, [key]: after } }));
    if (member.m === "routineParams") {
      const nameAt = (index: number): string => routineParamNames(key, index).name;
      const taken = new Set(
        Array.from({ length: before }, (_, index) => String(block.getFieldValue(nameAt(index)))),
      );
      for (let index = before; index < after; index++) {
        const name = unused(NEW_PARAMETER, taken);
        taken.add(name);
        block.setFieldValue(name, nameAt(index));
      }
    }
  } finally {
    Blockly.Events.setGroup(false);
  }
}

/** A context menu action of a block: its words, whether it can be taken now, and what it does. */
export interface BlockAction {
  readonly enabled: boolean;
  readonly run: () => void;
  readonly text: string;
}

/**
 * The context menu actions that grow and shrink a block's lists and add or drop its optional sockets.
 * @param block - The block.
 * @param spec - Its spec.
 * @returns The actions.
 */
function resizeActions(block: Blockly.Block, spec: BlockSpec): readonly BlockAction[] {
  const extra = blockExtra(block);

  return Object.entries(spec.members).flatMap(([key, member]): BlockAction[] => {
    const resize = resizable(key, member);
    if (resize !== undefined) {
      return [
        {
          enabled: true,
          run: () => {
            resizeList(block, spec, key, 1);
          },
          text: resize.add,
        },
        {
          enabled: listLength(block, key, resize) > resize.least,
          run: () => {
            resizeList(block, spec, key, -1);
          },
          text: resize.remove,
        },
      ];
    }
    if (member.m === "value" && member.optional === true) {
      const present = extra.present?.includes(key) === true;
      const others = (extra.present ?? []).filter((name) => name !== key);

      return [
        {
          enabled: true,
          run: () => {
            mutate(block, spec, (old) => ({
              ...old,
              present: present ? others : [...others, key],
            }));
          },
          text: present ? `Remove ${key}` : `Add ${key}`,
        },
      ];
    }

    return [];
  });
}

/**
 * The context menu actions a block of the language adds: growing and shrinking its lists, adding and dropping its optional sockets.
 * @param block - The block.
 * @returns The actions, none for a block of another language.
 */
export function blockMenu(block: Blockly.Block): readonly BlockAction[] {
  const typed = SPECS_BY_TYPE.get(block.type);

  return typed === undefined ? [] : [...resizeActions(block, typed.spec), ...orderActions(block)];
}

/** The hats whose order in the document is the order they run in, by group: the rules, and the routines. */
const ORDERED_GROUPS: readonly ((type: string) => boolean)[] = [
  (type) => type === "motes_rule",
  (type) => type.startsWith("motes_routine_"),
];

/** The actions that move a hat earlier or later in its group's order. */
const ORDER_ACTIONS = 2;
/** How far apart the hats of a group are put when their order changes, in workspace units. */
const ORDER_GAP = 32;

/**
 * The hats of a block's ordered group in the order the document gives them: by their recorded order, a hat made in the workspace after them, top to bottom.
 * @param block - A hat.
 * @returns The group's hats in order, empty for a block of no ordered group.
 */
function orderedGroup(block: Blockly.Block): readonly Blockly.Block[] {
  const test = ORDERED_GROUPS.find((group) => group(block.type));
  if (test === undefined) {
    return [];
  }
  const orderOf = (hat: Blockly.Block): number => blockExtra(hat).order ?? Number.POSITIVE_INFINITY;

  return block.workspace
    .getTopBlocks(false)
    .filter((hat) => test(hat.type))
    .toSorted((left, right) => {
      const difference = orderOf(left) - orderOf(right);

      return Number.isNaN(difference) || difference === 0
        ? left.getRelativeToSurfaceXY().y - right.getRelativeToSurfaceXY().y
        : difference;
    });
}

/**
 * Swaps a hat with its neighbour in the order its group runs in, as one undoable step: each hat of the group is numbered in its order, the two swap numbers, and on a drawn workspace the two swap places, so the order shows top to bottom.
 * @param group - The group's hats in order.
 * @param index - The position of the first of the two.
 */
function swapOrder(group: readonly Blockly.Block[], index: number): void {
  const first = group[index];
  const second = group[index + 1];
  if (first === undefined || second === undefined) {
    return;
  }
  Blockly.Events.setGroup(true);
  try {
    group.forEach((hat, position) => {
      const order = hat === first ? index + 1 : hat === second ? index : position;
      const typed = SPECS_BY_TYPE.get(hat.type);
      if (typed !== undefined && blockExtra(hat).order !== order) {
        mutate(hat, typed.spec, (old) => ({ ...old, order }));
      }
    });
    if (first instanceof Blockly.BlockSvg && second instanceof Blockly.BlockSvg) {
      const top = Math.min(first.getRelativeToSurfaceXY().y, second.getRelativeToSurfaceXY().y);
      const secondAt = second.getRelativeToSurfaceXY();
      second.moveBy(0, top - secondAt.y);
      const firstAt = first.getRelativeToSurfaceXY();
      first.moveBy(0, top + Math.ceil(second.getHeightWidth().height) + ORDER_GAP - firstAt.y);
    }
  } finally {
    Blockly.Events.setGroup(false);
  }
}

/**
 * The context menu actions that move a rule or a routine earlier or later in the order its group runs in, which decides the order of random draws.
 * @param block - The block.
 * @returns The actions, none for a block of no ordered group.
 */
function orderActions(block: Blockly.Block): readonly BlockAction[] {
  const group = orderedGroup(block);
  const index = group.indexOf(block);
  if (index < 0) {
    return [];
  }

  return [
    {
      enabled: index > 0,
      run: () => {
        swapOrder(group, index - 1);
      },
      text: "Run earlier",
    },
    {
      enabled: index < group.length - 1,
      run: () => {
        swapOrder(group, index);
      },
      text: "Run later",
    },
  ];
}

/**
 * How many actions of {@link blockMenu} a block can have, the most any spec gives: two for each list member, one for each optional socket, and the two that order a rule or a routine.
 * @returns The count.
 */
function menuSlots(): number {
  return Math.max(
    ...Object.values(BLOCK_SPECS)
      .flat()
      .map((spec) =>
        Object.entries(spec.members).reduce((total, [key, member]) => {
          if (resizable(key, member) !== undefined) {
            return total + 2;
          }

          return total + (member.m === "value" && member.optional === true ? 1 : 0);
        }, ORDER_ACTIONS),
      ),
  );
}
/** Where the actions sit in the context menu, after Blockly's own. */
const MENU_WEIGHT = 100;

/** Registers the context menu items that show a block's {@link blockMenu} actions, one item per place in the list. */
function registerMenu(): void {
  for (let slot = 0, slots = menuSlots(); slot < slots; slot++) {
    const action = (scope: Blockly.ContextMenuRegistry.Scope): BlockAction | undefined =>
      scope.block === undefined ? undefined : blockMenu(scope.block)[slot];
    Blockly.ContextMenuRegistry.registry.register({
      callback: (scope) => {
        action(scope)?.run();
      },
      displayText: (scope) => action(scope)?.text ?? "",
      id: `motes-block-action-${String(slot)}`,
      preconditionFn: (scope) => {
        const found = action(scope);
        if (found === undefined) {
          return "hidden";
        }

        return found.enabled ? "enabled" : "disabled";
      },
      scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK,
      weight: MENU_WEIGHT + slot,
    });
  }
}

/**
 * Whether a block holds steps or declarations: a slot of statements, a stack of a kind's fields, the branches of an `if`, or a hat's sections.
 * @param spec - The block's spec.
 * @returns Whether it does.
 */
function holdsSteps(spec: BlockSpec): boolean {
  return (
    spec.shape.as === "hat" ||
    Object.values(spec.members).some(
      (member) => member.m === "body" || member.m === "stack" || member.m === "clauses",
    )
  );
}

/**
 * Sets how a block connects, from its spec.
 * @param block - The block.
 * @param spec - Its spec.
 */
function connect(block: Blockly.Block, spec: BlockSpec): void {
  const { shape } = spec;
  switch (shape.as) {
    case "value": {
      block.setOutput(true, shape.condition === true ? [...CONDITION_CHECK] : [...VALUE_OUTPUT]);
      break;
    }
    case "statement": {
      block.setPreviousStatement(true, STATEMENT_CHECK);
      block.setNextStatement(true, STATEMENT_CHECK);
      break;
    }
    case "declaration": {
      block.setPreviousStatement(true, shape.check);
      block.setNextStatement(shape.last !== true, shape.check);
      break;
    }
    case "hat": {
      break;
    }
  }
  // A block that holds steps puts each slot on a row of its own, as Scratch's C blocks and hats do; any other block keeps its sockets in one line of text.
  block.setInputsInline(!holdsSteps(spec));
  block.setDeletable(!FIXED_HATS.has(spec.type));
}

function define(spec: BlockSpec, style: string): void {
  Blockly.Blocks[spec.type] = {
    init(this: Blockly.Block): void {
      this.setStyle(style);
      this.setTooltip(spec.tooltip);
      connect(this, spec);
      EXTRAS.set(this, {});
      reconcile(this, spec, {});
    },
    loadExtraState(this: Blockly.Block, state: unknown): void {
      const extra = extraOf(state);
      EXTRAS.set(this, extra);
      reconcile(this, spec, extra);
    },
    saveExtraState(this: Blockly.Block): BlockExtra | null {
      const extra = blockExtra(this);

      return Object.keys(extra).length > 0 ? extra : null;
    },
  };
}

function defineSetting(spec: BlockSpec, style: string): void {
  const options = settingOptions(spec.type) ?? [];
  Blockly.Blocks[spec.type] = {
    init(this: Blockly.Block): void {
      this.setStyle(style);
      this.setTooltip(spec.tooltip);
      this.setOutput(true, [...VALUE_OUTPUT]);
      this.setInputsInline(true);
      this.appendDummyInput().appendField(
        new NamedDropdown(options.map(([label, value]): Blockly.MenuOption => [label, value])),
        SETTING_FIELD,
      );
    },
  };
}

let registered = false;

/**
 * Registers a Blockly block type for every form of every kind of the document, the two setting shadows and the outputs hat. Each block builds its inputs from its spec and its extra state, coloured by its toolbox category. Registering again does nothing.
 */
export function registerDocumentBlocks(): void {
  if (registered) {
    return;
  }
  registered = true;
  for (const [kind, specs] of Object.entries(BLOCK_SPECS)) {
    const typed = SPECS_BY_TYPE.get(specs[0]?.type ?? "");
    if (typed === undefined) {
      throw new Error(`${kind} has no block`);
    }
    const { category } = BLOCK_CATALOGUE[typed.kind];
    for (const spec of specs) {
      define(spec, spec.shape.as === "hat" ? categoryHatStyle(category) : categoryStyle(category));
    }
  }
  define(OUTPUTS_SPEC, categoryHatStyle("Metrics"));
  registerMenu();
  for (const spec of SETTING_SPECS) {
    defineSetting(spec, categoryStyle("Model"));
  }
}
