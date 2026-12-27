import { DOCUMENT_VERSION, tiersOf } from "@mearman/motes/document";
import type { BlockKind, DocumentPath, MotesDocument } from "@mearman/motes/document";
import {
  AUTO_LAYOUT,
  hatKey,
  isRecord,
  listOf,
  memberOf,
  StateReader,
  StateWriter,
} from "./convert.ts";
import type { BlockState, InputState, WorkspaceReading, WorkspaceState } from "./convert.ts";
import { OUTPUTS_TYPE } from "./plan.ts";
import type { HatLayout, Position } from "./plan.ts";

// A document as a whole workspace of hats, and a workspace read back as a document.

function countBlocks(state: BlockState | undefined): number {
  if (state === undefined) {
    return 0;
  }
  const inner = Object.values(state.inputs ?? {}).reduce(
    (total, input) => total + (input.block?.inputs === undefined ? 0 : countBlocks(input.block)),
    0,
  );

  return 1 + inner + countBlocks(state.next?.block);
}

/**
 * The document as a workspace: the model hat holding the parameters, the constants, the space and the kinds; a hat for each routine, the setup and each rule; the outputs hat holding the metrics and layers; and the projection, when there is one. Every expression socket holds a shadow, a number is the shadow's own value, and each block's id is the path of its node. A hat sits where the document's `ui` puts it, or else in a column in the document's order; the model hat records both, so reading the workspace back writes `ui` only for a hat that has moved.
 * @param document - A document the schema accepts, whether or not the validator does.
 * @returns The workspace's JSON.
 */
export function documentToState(document: MotesDocument): WorkspaceState {
  const writer = new StateWriter();
  const hats: BlockState[] = [];
  const model = writer.node(
    "model",
    { name: document.name, tier: document.tier, title: document.title },
    [],
  );
  const space = writer.node("space", document.space, ["space"]);
  const sections = (
    key: "constants" | "kinds" | "params",
    kind: BlockKind,
  ): Record<string, InputState> => {
    const stack = writer.stack(document[key] ?? [], [key], () => kind);

    return stack === undefined ? {} : { [key]: stack };
  };
  hats.push({
    ...model,
    id: "model",
    inputs: {
      ...model.inputs,
      ...sections("params", "parameter"),
      ...sections("constants", "constant"),
      ...sections("kinds", "kind"),
      space: { block: space },
    },
  });
  (document.tiers ?? []).forEach((tier, index) => {
    const path = ["tiers", index];
    const hat = writer.node("tier", { id: tier.id, trivia: tier.trivia }, path);
    const kinds = writer.stack(tier.kinds, [...path, "kinds"], () => "kind");
    hats.push({
      ...hat,
      extraState: { ...hat.extraState, order: index },
      inputs: {
        ...hat.inputs,
        ...(kinds === undefined ? {} : { kinds }),
        space: { block: writer.node("space", tier.space, [...path, "space"]) },
      },
    });
  });
  document.routines.forEach((routine, index) => {
    const hat = writer.node("routine", routine, ["routines", index]);
    hats.push({ ...hat, extraState: { ...hat.extraState, order: index } });
  });
  // Each tier's setup and rules: the rules of all tiers are numbered in one order, the tiers' in turn, and a rule reads back into the tier of the kind it visits.
  let rules = 0;
  for (const tier of tiersOf(document)) {
    const { setup } = tier;
    if (setup !== undefined) {
      const hat = writer.node("setup", setup, [...tier.path, "setup"]);
      hats.push(
        tier.path.length === 0 || tier.id === undefined
          ? hat
          : { ...hat, extraState: { ...hat.extraState, tier: tier.id } },
      );
    }
    tier.rules.forEach((rule, index) => {
      const hat = writer.node("rule", rule, [...tier.path, "rules", index]);
      hats.push({ ...hat, extraState: { ...hat.extraState, order: rules } });
      rules += 1;
    });
  }
  (document.couplings ?? []).forEach((coupling, index) => {
    const hat = writer.node("coupling", coupling, ["couplings", index]);
    hats.push({ ...hat, extraState: { ...hat.extraState, order: index } });
  });
  const outputs: Record<string, InputState> = {};
  for (const [key, kind] of [
    ["metrics", "metric"],
    ["layers", "layer"],
    ["agentLayers", "agentLayer"],
  ] as const) {
    const stack = writer.stack(document[key], [key], () => kind);
    if (stack !== undefined) {
      outputs[key] = stack;
    }
  }
  hats.push({ id: "outputs", inputs: outputs, type: OUTPUTS_TYPE });
  if (document.projection !== undefined) {
    hats.push(writer.node("projection", document.projection, ["projection"]));
  }

  const placed: Record<string, Position> = {};
  let y = 0;
  const positioned = hats.map((hat) => {
    const key = hatKey(hat.type, hat.fields ?? {}, hat.extraState?.tier) ?? hat.type;
    const position = document.ui?.[key] ?? { x: 0, y };
    y = Math.max(y, position.y) + countBlocks(hat) * AUTO_LAYOUT.blockHeight + AUTO_LAYOUT.gap;
    placed[key] = position;

    return { ...hat, x: position.x, y: position.y };
  });
  const layout: HatLayout = {
    placed,
    ...(document.ui === undefined ? {} : { ui: document.ui }),
  };
  const [first, ...rest] = positioned;
  if (first === undefined) {
    throw new Error("a workspace always has the model hat");
  }

  return {
    blocks: {
      blocks: [{ ...first, extraState: { ...first.extraState, layout } }, ...rest],
      languageVersion: 0,
    },
  };
}

function positionOf(state: Readonly<Record<string, unknown>>): Position | undefined {
  const { x, y } = state;

  return typeof x === "number" && typeof y === "number" ? { x, y } : undefined;
}

function samePosition(left: Position | undefined, right: Position | undefined): boolean {
  if (left === undefined || right === undefined) {
    return false;
  }

  return left.x === right.x && left.y === right.y;
}

function orderOf(state: Readonly<Record<string, unknown>>): number {
  const order = memberOf(state.extraState, "order");

  return typeof order === "number" ? order : Number.POSITIVE_INFINITY;
}

function byOrder(
  left: Readonly<Record<string, unknown>>,
  right: Readonly<Record<string, unknown>>,
): number {
  const difference = orderOf(left) - orderOf(right);
  if (difference !== 0 && !Number.isNaN(difference)) {
    return difference;
  }

  return (positionOf(left)?.y ?? 0) - (positionOf(right)?.y ?? 0);
}

function readLayout(model: Readonly<Record<string, unknown>> | undefined): HatLayout {
  const layout = memberOf(model?.extraState, "layout");
  const placed = memberOf(layout, "placed");
  const ui = memberOf(layout, "ui");

  return {
    placed: isPositions(placed) ? placed : {},
    ...(isPositions(ui) ? { ui } : {}),
  };
}

function isPositions(value: unknown): value is Readonly<Record<string, Position>> {
  return (
    isRecord(value) &&
    Object.values(value).every((entry) => positionOf(isRecord(entry) ? entry : {}) !== undefined)
  );
}

/**
 * Reads a workspace back into a document: the model hat's name, title and sections, the routines and rules in their recorded order (a hat made in the workspace goes after them, top to bottom), the setup, the outputs and the projection. Blocks left loose on the workspace are not part of the document. `ui` is the document's own, with the position of each hat that has moved since it was drawn; a document drawn without `ui` reads back without one until a hat moves.
 * @param state - The workspace's JSON, as Blockly saves it.
 * @returns The document and the path of each block.
 */
export function stateToDocument(state: unknown): WorkspaceReading {
  const reader = new StateReader();
  const tops = listOf(memberOf(memberOf(state, "blocks"), "blocks")).filter(isRecord);
  const ofType = (test: (type: string) => boolean): Readonly<Record<string, unknown>>[] =>
    tops.filter((top) => typeof top.type === "string" && test(top.type));
  const [model] = ofType((type) => type === "motes_model");
  const setups = ofType((type) => type === "motes_setup");
  const [outputs] = ofType((type) => type === OUTPUTS_TYPE);
  const [projection] = ofType((type) => type === "motes_projection");
  const routines = ofType((type) => type.startsWith("motes_routine_")).toSorted(byOrder);
  const rules = ofType((type) => type === "motes_rule").toSorted(byOrder);
  const tierHats = ofType((type) => type === "motes_tier").toSorted(byOrder);
  const couplings = ofType((type) => type === "motes_coupling").toSorted(byOrder);
  const head = reader.block(model, []);
  const modelInputs = isRecord(model?.inputs) ? model.inputs : {};
  const outputInputs = isRecord(outputs?.inputs) ? outputs.inputs : {};
  const layout = readLayout(model);
  const ui: Record<string, Position> = { ...layout.ui };
  let moved = false;
  for (const top of [
    model,
    ...tierHats,
    ...routines,
    ...setups,
    ...rules,
    ...couplings,
    outputs,
    projection,
  ]) {
    const key =
      typeof top?.type === "string"
        ? hatKey(top.type, isRecord(top.fields) ? top.fields : {}, tierOf(top))
        : undefined;
    const position = top === undefined ? undefined : positionOf(top);
    if (
      key !== undefined &&
      position !== undefined &&
      !samePosition(position, layout.placed[key])
    ) {
      ui[key] = position;
      moved = true;
    }
  }
  const tierIds = tierHats.map((hat) => memberOf(hat.fields, "id"));
  const tierOfSetup = (setup: Readonly<Record<string, unknown>>): number => {
    const named = tierOf(setup);

    return named === undefined ? 0 : tierIds.indexOf(named) + 1;
  };
  const tierKinds = tierHats.map((hat, index) =>
    reader.stack(memberOf(hat.inputs, "kinds"), ["tiers", index, "kinds"]),
  );
  const rootKinds = reader.stack(modelInputs.kinds, ["kinds"]);
  const kindTier = new Map<unknown, number>([
    ...rootKinds.map((kind) => [memberOf(kind, "id"), 0] as const),
    ...tierKinds.flatMap((kinds, index) =>
      kinds.map((kind) => [memberOf(kind, "id"), index + 1] as const),
    ),
  ]);
  // A rule reads back into the tier of the kind it visits, keeping the order the rules run in; a rule of a kind no tier declares stays the model's own, as a document of one world holds it.
  const byTier = rules.map((rule) => kindTier.get(memberOf(rule.fields, "on")) ?? 0);
  const rulesOf = (tier: number, prefix: DocumentPath): unknown[] => {
    const own = rules.filter((_rule, index) => byTier[index] === tier);

    return own.map((rule, index) => reader.block(rule, [...prefix, "rules", index]));
  };
  const setupOf = (tier: number, prefix: DocumentPath): unknown => {
    const found = setups.find((setup) => tierOfSetup(setup) === tier);

    return found === undefined ? undefined : reader.block(found, [...prefix, "setup"]);
  };
  const tiers = tierHats.map((hat, index) => {
    const path = ["tiers", index];
    const node = reader.block(hat, path);
    const setup = setupOf(index + 1, path);

    return {
      ...(isRecord(node) ? node : {}),
      kinds: tierKinds[index],
      rules: rulesOf(index + 1, path),
      ...(setup === undefined ? {} : { setup }),
      space: reader.block(memberOf(memberOf(hat.inputs, "space"), "block"), [...path, "space"]),
    };
  });
  const constants = reader.stack(modelInputs.constants, ["constants"]);
  const draft = {
    ...(isRecord(head) ? head : {}),
    agentLayers: reader.stack(outputInputs.agentLayers, ["agentLayers"]),
    ...(constants.length === 0 ? {} : { constants }),
    ...(couplings.length === 0
      ? {}
      : {
          couplings: couplings.map((coupling, index) =>
            reader.block(coupling, ["couplings", index]),
          ),
        }),
    kinds: rootKinds,
    layers: reader.stack(outputInputs.layers, ["layers"]),
    metrics: reader.stack(outputInputs.metrics, ["metrics"]),
    params: reader.stack(modelInputs.params, ["params"]),
    ...(projection === undefined ? {} : { projection: reader.block(projection, ["projection"]) }),
    routines: routines.map((routine, index) => reader.block(routine, ["routines", index])),
    rules: rulesOf(0, []),
    setup: setupOf(0, []),
    space: reader.block(memberOf(modelInputs.space, "block"), ["space"]),
    ...(tiers.length === 0 ? {} : { tiers }),
    v: DOCUMENT_VERSION,
    ...(layout.ui !== undefined || moved ? { ui } : {}),
  };

  return { draft, paths: reader.paths };
}

/**
 * The tier a hat's extra state names: a setup's of a tier after the first.
 * @param top - The hat's JSON.
 * @returns The tier's name, or `undefined` for the model's own.
 */
function tierOf(top: Readonly<Record<string, unknown>>): string | undefined {
  const tier = memberOf(top.extraState, "tier");

  return typeof tier === "string" ? tier : undefined;
}
