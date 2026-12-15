import { BLOCK_KINDS, DOCUMENT_VERSION, tiersOf } from "@mearman/motes/document";
import type { BlockForm, BlockKind, DocumentPath, MotesDocument } from "@mearman/motes/document";
import {
  ABSENT,
  bodyNames,
  choiceValueNames,
  clauseNames,
  fieldValueNames,
  FLAG,
  itemName,
  ledgerNames,
  OUTPUTS_TYPE,
  rangeNames,
  routineParamNames,
  SETTING_FIELD,
  SETTING_TYPES,
  settingOptions,
  SETUP_TIER_FIELD,
} from "./plan.ts";
import {
  agentColourFields,
  agentSizeFields,
  readAgentColour,
  readAgentSize,
} from "./agent-fields.ts";
import type { BlockExtra, HatLayout, Position } from "./plan.ts";
import { BLOCK_SPECS, SPECS_BY_TYPE } from "./specs.ts";
import type { BlockSpec, Member, Socket } from "./spec-types.ts";

/** A block in Blockly's JSON form, as this language writes it. */
export interface BlockState {
  readonly type: string;
  readonly id?: string;
  readonly x?: number;
  readonly y?: number;
  readonly extraState?: BlockExtra;
  readonly fields?: Readonly<Record<string, number | string>>;
  readonly inputs?: Readonly<Record<string, InputState>>;
  readonly next?: { readonly block: BlockState };
  readonly icons?: { readonly comment: { readonly pinned: boolean; readonly text: string } };
}

/** What an input holds: its shadow, and the block dropped over it. */
export interface InputState {
  readonly block?: BlockState;
  readonly shadow?: BlockState;
}

/** A workspace in Blockly's JSON form: its top blocks. */
export interface WorkspaceState {
  readonly blocks: { readonly blocks: readonly BlockState[]; readonly languageVersion: 0 };
}

/** The value each socket holds when nothing is dropped in it, drawn as its shadow: zero, false, the visited mote, an empty list. */
export const SOCKET_DEFAULTS: Readonly<Record<Socket, unknown>> = {
  condition: { k: "false" },
  list: { items: [], k: "numbers" },
  mote: { k: "me" },
  number: 0,
};

/** The key of each hat in the document's `ui`: the model, the setup and the outputs by their role, and a rule or a routine by its name, so a hat keeps its place while its order changes. */
export function hatKey(
  type: string,
  fields: Readonly<Record<string, unknown>>,
): string | undefined {
  if (type === "motes_model") {
    return "model";
  }
  if (type === "motes_setup") {
    const tier = fields[SETUP_TIER_FIELD];

    return typeof tier === "string" && tier !== "" ? `setup:${tier}` : "setup";
  }
  if (type === "motes_tier" && typeof fields.id === "string") {
    return `tier:${fields.id}`;
  }
  if (type === "motes_coupling" && typeof fields.name === "string") {
    return `coupling:${fields.name}`;
  }
  if (type === OUTPUTS_TYPE) {
    return "outputs";
  }
  const { id, name } = fields;
  if (type === "motes_rule" && typeof name === "string") {
    return `rule:${name}`;
  }
  if (type.startsWith("motes_routine_") && typeof id === "string") {
    return `routine:${id}`;
  }

  return undefined;
}

/** How far apart hats are put when the document gives no position, and the height a block is guessed at until the view measures it, in workspace units. */
export const AUTO_LAYOUT = { blockHeight: 40, gap: 48 } as const;

const FORMS: ReadonlyMap<string, BlockForm> = new Map(
  BLOCK_KINDS.map((entry) => [entry.kind, entry.form]),
);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBlockKind(value: unknown): value is BlockKind {
  return typeof value === "string" && FORMS.has(value);
}

function memberOf(node: unknown, key: string): unknown {
  return isRecord(node) ? node[key] : undefined;
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The id a block drawn from a node at a path gets, so a finding at a path names the block it falls in. */
export function blockId(path: DocumentPath): string {
  return ["b", ...path.map(String)].join("/");
}

/**
 * The block type a node of a kind is drawn with: the kind's one form, or the first whose `const` and required `option` members match the node.
 * @param kind - The node's kind.
 * @param node - The node.
 * @returns The spec.
 * @throws Error when no form matches, which a node the schema accepts never does.
 */
export function specFor(kind: BlockKind, node: unknown): BlockSpec {
  const forms = BLOCK_SPECS[kind];
  const found = forms.find((spec) =>
    Object.entries(spec.members).every(([key, member]) => {
      const value = memberOf(node, key);
      if (member.m === "const") {
        return value === member.value;
      }
      if (member.m === "option" && member.optional !== true) {
        return member.options.some(([, option]) => option === value);
      }

      return true;
    }),
  );
  if (found === undefined) {
    throw new Error(`no block draws this ${kind}`);
  }

  return found;
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Writes nodes as blocks, each with the id of its path. */
class StateWriter {
  /**
   * The block of an expression.
   * @param node - The expression: a number or a node tagged by `k`.
   * @param path - Its path.
   * @param shadow - Whether it is drawn as a shadow, which ids apart from the block over it.
   * @returns The block.
   */
  public expression(node: unknown, path: DocumentPath, shadow = false): BlockState {
    const id = shadow ? `${blockId(path)}~` : blockId(path);
    if (typeof node === "number") {
      return { fields: { value: node }, id, type: "motes_number" };
    }
    const kind = memberOf(node, "k");
    if (!isBlockKind(kind)) {
      throw new Error(`${String(kind)} is not a kind of expression`);
    }

    return { ...this.node(kind, node, path), id };
  }

  /**
   * The input of a socket: the socket's shadow, holding the value itself when it is a number or the socket's default, and otherwise the value's block over it.
   * @param node - The expression in the socket.
   * @param socket - What the socket takes.
   * @param path - The expression's path.
   * @returns The input.
   */
  public socket(node: unknown, socket: Socket, path: DocumentPath): InputState {
    const fallback = SOCKET_DEFAULTS[socket];
    if (typeof node === "number" || sameValue(node, fallback)) {
      return { shadow: this.expression(node, path, true) };
    }

    return { block: this.expression(node, path), shadow: this.expression(fallback, path, true) };
  }

  /**
   * The input of a setting slot: the setting's shadow, or an expression over it.
   * @param node - A setting's word or an expression.
   * @param type - The shadow's type.
   * @param path - The setting's path.
   * @returns The input.
   */
  public setting(node: unknown, type: string, path: DocumentPath): InputState {
    const [first] = settingOptions(type) ?? [];
    const shadow = (value: string): BlockState => ({
      fields: { [SETTING_FIELD]: value },
      id: `${blockId(path)}~`,
      type,
    });
    if (typeof node === "string") {
      return { shadow: shadow(node) };
    }

    return { block: this.expression(node, path), shadow: shadow(first?.[1] ?? "") };
  }

  /**
   * A list of statements or declarations as a stack, each linked to the next.
   * @param nodes - The nodes.
   * @param path - The list's path.
   * @param kindOf - The kind of each node.
   * @returns The input holding the stack, or undefined for an empty list.
   */
  public stack(
    nodes: readonly unknown[],
    path: DocumentPath,
    kindOf: (node: unknown) => BlockKind,
  ): InputState | undefined {
    let next: BlockState | undefined;
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index];
      const block = this.node(kindOf(node), node, [...path, index]);
      next = next === undefined ? block : { ...block, next: { block: next } };
    }

    return next === undefined ? undefined : { block: next };
  }

  /**
   * The block of a node of any kind.
   * @param kind - The node's kind.
   * @param node - The node.
   * @param path - Its path.
   * @returns The block, with its fields, inputs and extra state.
   */
  public node(kind: BlockKind, node: unknown, path: DocumentPath): BlockState {
    const spec = specFor(kind, node);
    const fields: Record<string, number | string> = {};
    const inputs: Record<string, InputState> = {};
    const counts: Record<string, number> = {};
    const present: string[] = [];
    for (const [key, member] of Object.entries(spec.members)) {
      const value = memberOf(node, key);
      if (value !== undefined && "optional" in member) {
        present.push(key);
      }
      this.member({ counts, fields, inputs }, { key, member, path, value });
    }
    const trivia = memberOf(node, "trivia");
    const comment = commentOf(trivia);
    const extra: BlockExtra = {
      ...(Object.keys(counts).length > 0 ? { counts } : {}),
      ...(present.length > 0 ? { present } : {}),
      ...(trivia === undefined ? {} : { trivia }),
    };

    return {
      fields,
      id: blockId(path),
      inputs,
      type: spec.type,
      ...(Object.keys(extra).length > 0 ? { extraState: extra } : {}),
      ...(comment === undefined ? {} : { icons: { comment: { pinned: false, text: comment } } }),
    };
  }

  private member(
    into: {
      readonly counts: Record<string, number>;
      readonly fields: Record<string, number | string>;
      readonly inputs: Record<string, InputState>;
    },
    at: {
      readonly key: string;
      readonly member: Member;
      readonly path: DocumentPath;
      readonly value: unknown;
    },
  ): void {
    const { counts, fields, inputs } = into;
    const { key, member, path, value } = at;
    const here = [...path, key];
    switch (member.m) {
      case "value": {
        if (value !== undefined) {
          inputs[key] = this.socket(value, member.socket, here);
        }
        break;
      }
      case "values": {
        const items = listOf(value);
        counts[key] = items.length;
        items.forEach((item, index) => {
          inputs[itemName(key, index)] = this.socket(item, member.socket, [...here, index]);
        });
        break;
      }
      case "body": {
        const stack = this.stack(listOf(value), here, statementKind);
        if (stack !== undefined) {
          inputs[key] = stack;
        }
        break;
      }
      case "stack": {
        const stack = this.stack(listOf(value), here, () => "field");
        if (stack !== undefined) {
          inputs[key] = stack;
        }
        break;
      }
      case "setting": {
        inputs[key] = this.setting(value, SETTING_TYPES[member.shadow], here);
        break;
      }
      case "clauses": {
        const clauses = listOf(value);
        counts[key] = clauses.length;
        clauses.forEach((clause, index) => {
          const names = clauseNames(index);
          const branch = [...here, index];
          inputs[names.when] = this.socket(memberOf(clause, "when"), "condition", [
            ...branch,
            "when",
          ]);
          const body = this.stack(
            listOf(memberOf(clause, "body")),
            [...branch, "body"],
            statementKind,
          );
          if (body !== undefined) {
            inputs[names.body] = body;
          }
        });
        break;
      }
      case "bodies": {
        const bodies = listOf(value);
        counts[key] = bodies.length;
        bodies.forEach((body, index) => {
          const names = bodyNames(key, index);
          fields[names.name] = String(memberOf(body, "name"));
          fields[names.kind] = String(memberOf(body, "kind"));
          for (const member of ["au", "angle", "speed"] as const) {
            const number = memberOf(body, member);
            fields[names[member]] = typeof number === "number" ? number : 0;
          }
        });
        break;
      }
      case "ledgers": {
        const ledgers = listOf(value);
        counts[key] = ledgers.length;
        ledgers.forEach((ledger, index) => {
          const names = ledgerNames(key, index);
          fields[names.fromKind] = String(memberOf(memberOf(ledger, "from"), "kind"));
          fields[names.fromField] = String(memberOf(memberOf(ledger, "from"), "field"));
          fields[names.toKind] = String(memberOf(memberOf(ledger, "to"), "kind"));
          fields[names.toField] = String(memberOf(memberOf(ledger, "to"), "field"));
        });
        break;
      }
      case "fieldValues": {
        const pairs = listOf(value);
        counts[key] = pairs.length;
        pairs.forEach((pair, index) => {
          const names = fieldValueNames(index);
          fields[names.field] = String(memberOf(pair, "field"));
          inputs[names.value] = this.socket(memberOf(pair, "value"), "number", [
            ...here,
            index,
            "value",
          ]);
        });
        break;
      }
      case "name":
      case "text": {
        fields[key] = typeof value === "string" ? value : "";
        break;
      }
      case "number": {
        fields[key] = typeof value === "number" ? value : (member.absent ?? 0);
        break;
      }
      case "option": {
        fields[key] = typeof value === "string" ? value : ABSENT;
        break;
      }
      case "flag": {
        fields[key] = value === true ? FLAG.true : FLAG.false;
        break;
      }
      case "mark": {
        fields[key] = value === true ? FLAG.true : ABSENT;
        break;
      }
      case "agentColour": {
        for (const [name, field] of Object.entries(agentColourFields(key, value))) {
          fields[name] = field;
        }
        break;
      }
      case "agentHeading": {
        const names = listOf(value);
        counts[key] = names.length;
        names.forEach((name, index) => {
          fields[itemName(key, index)] = String(name);
        });
        break;
      }
      case "agentSize": {
        for (const [name, field] of Object.entries(agentSizeFields(key, value))) {
          fields[name] = field;
        }
        break;
      }
      case "choiceValue": {
        for (const [name, text] of Object.entries(choiceFields(key, value))) {
          fields[name] = text;
        }
        break;
      }
      case "choiceValues": {
        const values = listOf(value);
        counts[key] = values.length;
        values.forEach((item, index) => {
          for (const [name, text] of Object.entries(choiceFields(itemName(key, index), item))) {
            fields[name] = text;
          }
        });
        break;
      }
      case "routineParams": {
        const params = listOf(value);
        counts[key] = params.length;
        params.forEach((param, index) => {
          const names = routineParamNames(key, index);
          fields[names.name] = String(memberOf(param, "name"));
          fields[names.type] = String(memberOf(param, "t"));
          const kind = memberOf(param, "kind");
          fields[names.kind] = typeof kind === "string" ? kind : "";
        });
        break;
      }
      case "range": {
        const names = rangeNames(key);
        // An automatic range shows the ends a fixed one starts from, 0 to 1, which it does not read back.
        const [min = 0, max = 1] = Array.isArray(value) ? listOf(value) : [];
        fields[names.mode] = Array.isArray(value) ? "fixed" : "auto";
        inputs[names.min] = this.socket(min, "number", [...here, 0]);
        inputs[names.max] = this.socket(max, "number", [...here, 1]);
        break;
      }
      case "const": {
        break;
      }
    }
  }
}

function statementKind(node: unknown): BlockKind {
  const kind = memberOf(node, "k");
  if (!isBlockKind(kind)) {
    throw new Error(`${String(kind)} is not a kind of statement`);
  }

  return kind;
}

function commentOf(trivia: unknown): string | undefined {
  const lines = memberOf(trivia, "c");

  return Array.isArray(lines) && lines.length > 0 ? lines.map(String).join("\n") : undefined;
}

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
 * The document as a workspace: the model hat holding the parameters, the space and the kinds; a hat for each routine, the setup and each rule; and the outputs hat holding the metrics and layers. Every expression socket holds a shadow, a number is the shadow's own value, and each block's id is the path of its node. A hat sits where the document's `ui` puts it, or else in a column in the document's order; the model hat records both, so reading the workspace back writes `ui` only for a hat that has moved.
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
  const sections = (key: "kinds" | "params", kind: BlockKind): Record<string, InputState> => {
    const stack = writer.stack(document[key], [key], () => kind);

    return stack === undefined ? {} : { [key]: stack };
  };
  hats.push({
    ...model,
    id: "model",
    inputs: {
      ...model.inputs,
      ...sections("params", "parameter"),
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
      hats.push({
        ...hat,
        fields: {
          ...hat.fields,
          [SETUP_TIER_FIELD]: tier.path.length === 0 ? "" : (tier.id ?? ""),
        },
      });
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

  const placed: Record<string, Position> = {};
  let y = 0;
  const positioned = hats.map((hat) => {
    const key = hatKey(hat.type, hat.fields ?? {}) ?? hat.type;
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

/** What a workspace reads back as: the document it holds, which the schema and the validator may still refuse, and the path in it of each block. */
export interface WorkspaceReading {
  /** The document, built from the blocks, of unknown validity. */
  readonly draft: unknown;
  /** The path of the node each block stands for, by block id. */
  readonly paths: ReadonlyMap<string, DocumentPath>;
}

/** Reads blocks back into nodes, recording the path of each. */
class StateReader {
  public readonly paths = new Map<string, DocumentPath>();

  /**
   * The node a block stands for.
   * @param state - The block's JSON.
   * @param path - Its path.
   * @returns The node, or undefined for a block of no node.
   */
  public block(state: unknown, path: DocumentPath): unknown {
    if (!isRecord(state)) {
      return undefined;
    }
    const { id, type } = state;
    if (typeof id === "string") {
      this.paths.set(id, path);
    }
    const fields = isRecord(state.fields) ? state.fields : {};
    if (type === "motes_number") {
      return fields.value;
    }
    const typed = typeof type === "string" ? SPECS_BY_TYPE.get(type) : undefined;
    if (typed === undefined) {
      return undefined;
    }
    const inputs = isRecord(state.inputs) ? state.inputs : {};
    const extra = isRecord(state.extraState) ? state.extraState : {};
    const node: Record<string, unknown> = {};
    if (FORMS.get(typed.kind) !== "declaration") {
      node.k = typed.kind;
    }
    for (const [key, member] of Object.entries(typed.spec.members)) {
      const value = this.member({ extra, fields, inputs }, { key, member, path });
      if (value !== undefined) {
        node[key] = value;
      }
    }
    const trivia = triviaOf(extra.trivia, state.icons);
    if (trivia !== undefined) {
      node.trivia = trivia;
    }

    return node;
  }

  /**
   * The value in an input: the block dropped in it, or its shadow.
   * @param input - The input's JSON.
   * @param path - The value's path.
   * @returns The value.
   */
  public input(input: unknown, path: DocumentPath): unknown {
    const block = memberOf(input, "block") ?? memberOf(input, "shadow");
    if (isRecord(block) && typeof block.type === "string") {
      const options = settingOptions(block.type);
      if (options !== undefined) {
        return memberOf(block.fields, SETTING_FIELD);
      }
    }

    return this.block(block, path);
  }

  /**
   * The nodes of a stack, in order.
   * @param input - The input holding the stack.
   * @param path - The list's path.
   * @returns The nodes.
   */
  public stack(input: unknown, path: DocumentPath): unknown[] {
    const nodes: unknown[] = [];
    let block = memberOf(input, "block");
    while (isRecord(block)) {
      nodes.push(this.block(block, [...path, nodes.length]));
      block = memberOf(block.next, "block");
    }

    return nodes;
  }

  private member(
    from: {
      readonly extra: Readonly<Record<string, unknown>>;
      readonly fields: Readonly<Record<string, unknown>>;
      readonly inputs: Readonly<Record<string, unknown>>;
    },
    at: { readonly key: string; readonly member: Member; readonly path: DocumentPath },
  ): unknown {
    const { extra, fields, inputs } = from;
    const { key, member, path } = at;
    const here = [...path, key];
    const field = fields[key];
    const counted = (start: number): number => {
      const counts = memberOf(extra, "counts");
      const value = memberOf(counts, key);

      return typeof value === "number" ? value : start;
    };
    const wasPresent = listOf(extra.present).includes(key);
    switch (member.m) {
      case "value": {
        return member.optional === true && !wasPresent ? undefined : this.input(inputs[key], here);
      }
      case "values": {
        return Array.from({ length: counted(member.start) }, (_, index) =>
          this.input(inputs[itemName(key, index)], [...here, index]),
        );
      }
      case "body":
      case "stack": {
        return this.stack(inputs[key], here);
      }
      case "setting": {
        return this.input(inputs[key], here);
      }
      case "clauses": {
        return Array.from({ length: counted(1) }, (_, index) => {
          const names = clauseNames(index);
          const branch = [...here, index];

          return {
            body: this.stack(inputs[names.body], [...branch, "body"]),
            when: this.input(inputs[names.when], [...branch, "when"]),
          };
        });
      }
      case "bodies": {
        return Array.from({ length: counted(0) }, (_, index) => {
          const names = bodyNames(key, index);

          return {
            angle: fields[names.angle],
            au: fields[names.au],
            kind: fields[names.kind],
            name: fields[names.name],
            speed: fields[names.speed],
          };
        });
      }
      case "ledgers": {
        return Array.from({ length: counted(0) }, (_, index) => {
          const names = ledgerNames(key, index);

          return {
            from: { field: fields[names.fromField], kind: fields[names.fromKind] },
            to: { field: fields[names.toField], kind: fields[names.toKind] },
          };
        });
      }
      case "fieldValues": {
        return Array.from({ length: counted(0) }, (_, index) => {
          const names = fieldValueNames(index);

          return {
            field: fields[names.field],
            value: this.input(inputs[names.value], [...here, index, "value"]),
          };
        });
      }
      case "name":
      case "text": {
        return member.optional === true && !wasPresent && field === "" ? undefined : field;
      }
      case "number": {
        return member.optional === true && !wasPresent && field === (member.absent ?? 0)
          ? undefined
          : field;
      }
      case "option": {
        return field === ABSENT ? undefined : field;
      }
      case "flag": {
        return field === FLAG.true;
      }
      case "mark": {
        return field === FLAG.true ? true : undefined;
      }
      case "agentColour": {
        return readAgentColour(fields, key);
      }
      case "agentHeading": {
        const names = Array.from(
          { length: counted(0) },
          (_, index) => fields[itemName(key, index)],
        );

        // A heading with no fields is no heading: the document has none to list.
        return names.length === 0 ? undefined : names;
      }
      case "agentSize": {
        return readAgentSize(fields, key);
      }
      case "choiceValue": {
        return readChoice(fields, key);
      }
      case "choiceValues": {
        return Array.from({ length: counted(0) }, (_, index) =>
          readChoice(fields, itemName(key, index)),
        );
      }
      case "routineParams": {
        return Array.from({ length: counted(0) }, (_, index) => {
          const names = routineParamNames(key, index);
          const type = fields[names.type];

          // Only a mote has a kind; the kind field of another type shows the last kind chosen, which the document does not hold.
          return type === "mote"
            ? { kind: fields[names.kind], name: fields[names.name], t: type }
            : { name: fields[names.name], t: type };
        });
      }
      case "range": {
        const names = rangeNames(key);

        return fields[names.mode] === "auto"
          ? "auto"
          : [
              this.input(inputs[names.min], [...here, 0]),
              this.input(inputs[names.max], [...here, 1]),
            ];
      }
      case "const": {
        return member.value;
      }
    }

    return undefined;
  }
}

/**
 * The fields of a choice parameter's value: the dropdown of its type and the text of its value.
 * @param key - The value's name.
 * @param value - A number or a text.
 * @returns The fields by name.
 */
function choiceFields(key: string, value: unknown): Readonly<Record<string, string>> {
  const names = choiceValueNames(key);

  return {
    [names.type]: typeof value === "number" ? "number" : "text",
    [names.value]: String(value),
  };
}

/**
 * Reads a choice parameter's value: the text as typed, or the number it spells when its type is number. A number's text is the shortest that reads back as the same number, so a value reads back exactly; text that spells no number stays text, which the schema then names.
 * @param fields - The block's fields.
 * @param key - The value's name.
 * @returns The value.
 */
function readChoice(fields: Readonly<Record<string, unknown>>, key: string): unknown {
  const names = choiceValueNames(key);
  const text = fields[names.value];
  if (fields[names.type] !== "number" || typeof text !== "string") {
    return text;
  }
  const number = Number(text);

  return text.trim() === "" || Number.isNaN(number) ? text : number;
}

/**
 * The trivia of a block: the one it was drawn with, with its comment lines replaced by the block's comment when that was edited, and removed when it was deleted.
 * @param kept - The trivia the block was drawn with.
 * @param icons - The block's icons.
 * @returns The trivia, or undefined for none.
 */
function triviaOf(kept: unknown, icons: unknown): unknown {
  const text = memberOf(memberOf(icons, "comment"), "text");
  const before = commentOf(kept);
  if (text === before || (text === undefined && before === undefined)) {
    return kept;
  }
  const rest = isRecord(kept)
    ? Object.fromEntries(Object.entries(kept).filter(([key]) => key !== "c"))
    : {};
  const lines = typeof text === "string" && text !== "" ? { c: text.split("\n") } : {};
  const trivia = { ...rest, ...lines };

  return Object.keys(trivia).length > 0 ? trivia : undefined;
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
 * Reads a workspace back into a document: the model hat's name, title and sections, the routines and rules in their recorded order (a hat made in the workspace goes after them, top to bottom), the setup and the outputs. Blocks left loose on the workspace are not part of the document. `ui` is the document's own, with the position of each hat that has moved since it was drawn; a document drawn without `ui` reads back without one until a hat moves.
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
  for (const top of [model, ...tierHats, ...routines, ...setups, ...rules, ...couplings, outputs]) {
    const key =
      typeof top?.type === "string"
        ? hatKey(top.type, isRecord(top.fields) ? top.fields : {})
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
    const named = memberOf(setup.fields, SETUP_TIER_FIELD);

    return typeof named === "string" && named !== "" ? tierIds.indexOf(named) + 1 : 0;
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
  const draft = {
    ...(isRecord(head) ? head : {}),
    agentLayers: reader.stack(outputInputs.agentLayers, ["agentLayers"]),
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
 * Strips the ids from a block and the blocks it holds, as a toolbox entry and a new socket's shadow carry none: Blockly gives each copy its own.
 * @param state - The block.
 * @returns The block without ids.
 */
export function withoutIds(state: BlockState): BlockState {
  const { extraState, fields, icons, inputs, next, type, x, y } = state;

  return {
    type,
    ...(extraState === undefined ? {} : { extraState }),
    ...(fields === undefined ? {} : { fields }),
    ...(icons === undefined ? {} : { icons }),
    ...(x === undefined ? {} : { x }),
    ...(y === undefined ? {} : { y }),
    ...(inputs === undefined
      ? {}
      : {
          inputs: Object.fromEntries(
            Object.entries(inputs).map(([name, input]) => [
              name,
              {
                ...(input.block === undefined ? {} : { block: withoutIds(input.block) }),
                ...(input.shadow === undefined ? {} : { shadow: withoutIds(input.shadow) }),
              },
            ]),
          ),
        }),
    ...(next === undefined ? {} : { next: { block: withoutIds(next.block) } }),
  };
}

/**
 * What a socket of a block takes, by the input's name: the member it shows, an item of a list member, a branch's condition or a spawned field's value.
 * @param spec - The block's spec.
 * @param name - The input's name.
 * @returns What the socket takes, or undefined for an input that is not a socket.
 */
export function socketOf(spec: BlockSpec, name: string): Socket | undefined {
  for (const [key, member] of Object.entries(spec.members)) {
    if (member.m === "value" && key === name) {
      return member.socket;
    }
    if (member.m === "values" && new RegExp(`^${key}\\d+$`, "u").test(name)) {
      return member.socket;
    }
    if (member.m === "clauses" && /^when\d+$/u.test(name)) {
      return "condition";
    }
    if (member.m === "fieldValues" && /^value\d+$/u.test(name)) {
      return "number";
    }
  }

  return undefined;
}

/**
 * The shadow a socket of a block holds when nothing is dropped in it.
 * @param spec - The block's spec.
 * @param name - The socket's input name.
 * @returns The shadow's JSON, without ids.
 */
export function shadowOf(spec: BlockSpec, name: string): BlockState {
  const socket = socketOf(spec, name) ?? "number";

  return withoutIds(new StateWriter().expression(SOCKET_DEFAULTS[socket], [], true));
}

/**
 * A block for a node, without ids, as the toolbox offers it.
 * @param kind - The node's kind.
 * @param node - The node.
 * @returns The block's JSON.
 */
export function blockOfNode(kind: BlockKind, node: unknown): BlockState {
  return withoutIds(new StateWriter().node(kind, node, []));
}
