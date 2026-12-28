import { BINARY_MATH, PALETTES } from "@mearman/motes/document";
import { messageParts, SETTING_OPTIONS } from "./specs.ts";
import { options } from "./spec-types.ts";
import type { BlockSpec, Member, NameSource, Options, StackCheck } from "./spec-types.ts";

/** What a block keeps beside its fields and child blocks, as its extra state: the trivia of its node, which optional members are present, how many items each list member has, the order of a hat among its kind, and on the model hat the positions the document gave and the ones it was drawn at. */
export interface BlockExtra {
  readonly counts?: Readonly<Record<string, number>>;
  readonly layout?: HatLayout;
  readonly order?: number;
  readonly present?: readonly string[];
  /** On the setup hat of a tier after the first, the tier's name: the document holds a setup in its tier, and its node does not name it. */
  readonly tier?: string;
  readonly trivia?: unknown;
}

/** Where a hat sits on the workspace. */
export interface Position {
  readonly x: number;
  readonly y: number;
}

/** The model hat's record of the hats' positions: the document's `ui` as it was given, if it was, and where each hat was put when the document was drawn, so a hat the user moves can be told from one left where it was drawn. */
export interface HatLayout {
  readonly placed: Readonly<Record<string, Position>>;
  readonly ui?: Readonly<Record<string, Position>>;
}

/** A field of a block: fixed words, typed text, a typed number or a dropdown. */
export type FieldPlan =
  | { readonly field: "dropdown"; readonly name: string; readonly options: Options }
  | {
      readonly field: "label";
      readonly text: string;
      /** The dropdown of a type, for words shown only while the type is of a kind of mote. */
      readonly kindOf?: string;
    }
  | {
      readonly field: "names";
      readonly name: string;
      readonly of: NameSource;
      /** The dropdown of a type, for a kind shown only while the type is of a kind of mote. */
      readonly kindOf?: string;
      /** Whether the dropdown also offers nothing. */
      readonly optional?: true;
    }
  | { readonly field: "number"; readonly name: string }
  | { readonly field: "text"; readonly name: string };

/** An input of a block with the fields drawn before it. */
export interface InputPlan {
  readonly name: string;
  /** A row's end, after which the block's next input starts a row of its own, takes no block. */
  readonly input: "dummy" | "endRow" | "statement" | "value";
  /** The connection check: the declarations a statement input takes, or `Boolean` for a condition socket so it is drawn as one. */
  readonly check: readonly string[] | null;
  readonly fields: readonly FieldPlan[];
  /** The list member whose items follow, for the input that heads them, which carries the buttons that add an item and take one away. */
  readonly list?: string;
}

/** The check of a socket for a condition: it names `Value`, which every value block's output names too, so any expression still fits and a document whose condition is a number reads back as it was. */
export const CONDITION_CHECK = ["Boolean", "Value"] as const;
/** The output check of a value block. */
export const VALUE_OUTPUT = ["Value"] as const;
/** The check of a statement connection. */
export const STATEMENT_CHECK = "Statement";

/** The value of a dropdown for an optional member that is absent. */
export const ABSENT = "";
/** The values of a flag dropdown. */
export const FLAG = { false: "FALSE", true: "TRUE" } as const;

/**
 * The name of the input of one item of a list member.
 * @param key - The member.
 * @param index - The item's position.
 * @returns The input's name.
 */
export function itemName(key: string, index: number): string {
  return `${key}${String(index)}`;
}

/** The names of the parts of the `index`th branch of an `if`. */
export function clauseNames(index: number): { readonly body: string; readonly when: string } {
  return { body: itemName("do", index), when: itemName("when", index) };
}

/** The names of the parts of the `index`th field a spawn sets. */
export function fieldValueNames(index: number): { readonly field: string; readonly value: string } {
  return { field: itemName("field", index), value: itemName("value", index) };
}

/** The names of the parts of a range member: the dropdown of its mode and the sockets of its ends, which hold numbers or arithmetic over the parameters. */
export function rangeNames(key: string): {
  readonly max: string;
  readonly min: string;
  readonly mode: string;
} {
  return { max: `${key}_max`, min: `${key}_min`, mode: `${key}_mode` };
}

/**
 * The name of the end of the row an input closes.
 * @param input - The input's name.
 * @returns The row end's name.
 */
export function endName(input: string): string {
  return `${input}_end`;
}

/** Whether a choice parameter's value is a number or a text, as its dropdown says. */
export const CHOICE_TYPES: Options = [
  ["number", "number"],
  ["text", "text"],
];

/** The types a routine's parameter takes: a number, a list of numbers, a mote of a kind or a list of the motes of a kind. */
export const ROUTINE_PARAM_TYPES: Options = [
  ["number", "number"],
  ["list of numbers", "numbers"],
  ["mote", "mote"],
  ["list of motes", "motes"],
];

/** The types a reporter gives: a condition, and those a parameter takes. */
export const ROUTINE_RESULT_TYPES: Options = [...ROUTINE_PARAM_TYPES, ["condition", "condition"]];

/** The types of a routine's parameter or result that have a kind. */
const KINDED: ReadonlySet<unknown> = new Set(["mote", "motes"]);

/**
 * Whether what a routine takes or gives is of a kind of mote.
 * @param type - The type, as its dropdown holds it.
 * @returns True for a mote and a list of motes.
 */
export function hasKind(type: unknown): boolean {
  return KINDED.has(type);
}

/** The names of the fields of what a reporter gives. */
export function routineResultNames(key: string): { readonly kind: string; readonly type: string } {
  return { kind: `${key}_kind`, type: `${key}_type` };
}

/** The names of the fields of a choice value: the dropdown of its type and the text of its value. */
export function choiceValueNames(key: string): { readonly type: string; readonly value: string } {
  return { type: `${key}_type`, value: `${key}_value` };
}

/** The names of the fields of the `index`th parameter of a routine. */
export function routineParamNames(
  key: string,
  index: number,
): { readonly kind: string; readonly name: string; readonly type: string } {
  const item = itemName(key, index);

  return { kind: `${item}_kind`, name: `${item}_name`, type: `${item}_type` };
}

/** The palettes an agent layer's colour takes. */
const PALETTE_OPTIONS: Options = options(PALETTES);

/** The palette the colour of an agent layer shows while it follows a class, which the document does not hold. */
export const DEFAULT_PALETTE = "sequential";

/** What an agent layer's colour follows: a class of the categorical palette, or a field through a palette. */
export const COLOUR_BY: Options = [
  ["a class", "class"],
  ["a field", "field"],
];

/** What an agent layer's size follows: nothing, so every mark is the same size, or a field. */
export const SIZE_BY: Options = [
  ["nothing", ABSENT],
  ["a field", "field"],
];

/**
 * The name of the range of an agent layer's colour or size, which its names are made from.
 * @param key - The member's name.
 * @returns The range's name.
 */
export function agentRangeKey(key: string): string {
  return `${key}_range`;
}

/** The names of the fields of an agent layer's colour. */
export function agentColourNames(key: string): {
  readonly by: string;
  readonly class: string;
  readonly field: string;
  readonly palette: string;
} {
  return {
    by: `${key}_by`,
    class: `${key}_class`,
    field: `${key}_field`,
    palette: `${key}_palette`,
  };
}

/** The names of the fields of an agent layer's size. */
export function agentSizeNames(key: string): { readonly by: string; readonly field: string } {
  return { by: `${key}_by`, field: `${key}_field` };
}

/**
 * The names of the fields of one body of a ring system: its name, kind, distance, angle and speed.
 * @param key - The member's name.
 * @param index - The body's index.
 * @returns The field names.
 */
export function bodyNames(
  key: string,
  index: number,
): {
  readonly angle: string;
  readonly au: string;
  readonly kind: string;
  readonly name: string;
  readonly speed: string;
} {
  const item = itemName(key, index);

  return {
    angle: `${item}_angle`,
    au: `${item}_au`,
    kind: `${item}_kind`,
    name: `${item}_name`,
    speed: `${item}_speed`,
  };
}

/**
 * The names of the fields of one ledger of a coupling: the parent's kind and field, and the child's.
 * @param key - The member's name.
 * @param index - The ledger's index.
 * @returns The field names.
 */
export function ledgerNames(
  key: string,
  index: number,
): {
  readonly fromField: string;
  readonly fromKind: string;
  readonly toField: string;
  readonly toKind: string;
} {
  const item = itemName(key, index);

  return {
    fromField: `${item}_from_field`,
    fromKind: `${item}_from_kind`,
    toField: `${item}_to_field`,
    toKind: `${item}_to_kind`,
  };
}

/**
 * The names of the fields of a reference to a field of a kind.
 * @param key - The member's name.
 * @returns The field names.
 */
export function fieldRefNames(key: string): { readonly field: string; readonly kind: string } {
  return { field: `${key}_field`, kind: `${key}_kind` };
}

/**
 * The names of the fields of one item of a list of fields and the reporters that give them.
 * @param key - The member's name.
 * @param index - The item's index.
 * @returns The field names.
 */
export function fieldReporterNames(
  key: string,
  index: number,
): { readonly field: string; readonly kind: string; readonly reporter: string } {
  const item = itemName(key, index);

  return { ...fieldRefNames(item), reporter: `${item}_reporter` };
}

/** The kinds of body a ring system's bodies are chosen from: the star and the planets. */
const BODY_KIND_OPTIONS: Options = options([
  "star",
  "rocky",
  "rockyDead",
  "rockyMined",
  "gasGiant",
]);

/** The name of the dummy input that starts a list member, holding the words before its items. */
export function headName(key: string): string {
  return `${key}_head`;
}

/** The modes of a range: automatic, or the two numbers the fields hold. */
export const RANGE_OPTIONS: Options = [
  ["automatic", "auto"],
  ["from", "fixed"],
];

/** The document sections a hat holds, beside the members of its own node: the model hat holds the parameters, the constants, the space and the kinds, and the outputs hat the metrics and layers. */
export interface Section {
  readonly key: "agentLayers" | "constants" | "kinds" | "layers" | "metrics" | "params" | "space";
  readonly check: StackCheck;
  readonly label: string;
}

/** The type of the hat that holds the metrics and the layers, which no node of its own stands for. */
export const OUTPUTS_TYPE = "motes_outputs";

/** The sections each hat holds, by its type. */
export const SECTIONS: Readonly<Record<string, readonly Section[]>> = {
  [OUTPUTS_TYPE]: [
    { check: "Metric", key: "metrics", label: "metrics" },
    { check: "Layer", key: "layers", label: "layers" },
    { check: "AgentLayer", key: "agentLayers", label: "agent layers" },
  ],
  motes_model: [
    { check: "Parameter", key: "params", label: "parameters" },
    { check: "Constant", key: "constants", label: "constants" },
    { check: "Space", key: "space", label: "space" },
    { check: "Kind", key: "kinds", label: "kinds" },
  ],
  motes_tier: [
    { check: "Space", key: "space", label: "space" },
    { check: "Kind", key: "kinds", label: "kinds" },
  ],
};

/** The outputs hat as a block type of its own: its text and its tooltip. */
export const OUTPUTS_SPEC: BlockSpec = {
  members: {},
  message: "show",
  shape: { as: "hat" },
  tooltip: "What the model plots and draws: its metrics and layers.",
  type: OUTPUTS_TYPE,
};

/** Collects fields until an input takes them. */
class Planner {
  public readonly inputs: InputPlan[] = [];

  private pending: FieldPlan[] = [];

  public field(field: FieldPlan): void {
    this.pending.push(field);
  }

  public input(name: string, input: InputPlan["input"], check: InputPlan["check"] = null): void {
    // The words before a slot of steps head a row of their own, as a hat's or a C block's do, rather than sitting beside the slot's mouth.
    if (input === "statement" && this.pending.length > 0) {
      this.inputs.push({
        check: null,
        fields: this.pending,
        input: "dummy",
        name: `${name}_label`,
      });
      this.pending = [];
    }
    this.inputs.push({ check, fields: this.pending, input, name });
    this.pending = [];
  }

  /**
   * Heads a list with the words gathered so far.
   * @param key - The list member.
   * @param input - The head's form.
   */
  public head(key: string, input: "dummy" | "endRow"): void {
    this.inputs.push({
      check: null,
      fields: this.pending,
      input,
      list: key,
      name: headName(key),
    });
    this.pending = [];
  }

  /** Drops the words gathered for an input that is not drawn. */
  public drop(): void {
    this.pending = [];
  }

  public finish(): void {
    if (this.pending.length > 0) {
      this.input("tail", "dummy");
    }
  }
}

function count(extra: BlockExtra, key: string, start: number): number {
  return extra.counts?.[key] ?? start;
}

function present(extra: BlockExtra, key: string): boolean {
  return extra.present?.includes(key) === true;
}

function socketCheck(member: Extract<Member, { m: "value" | "values" }>): InputPlan["check"] {
  return member.socket === "condition" ? CONDITION_CHECK : null;
}

/** Plans the kind of what a routine takes or gives, shown only while its type has one. */
function planKind(
  planner: Planner,
  { kind, type }: { readonly kind: string; readonly type: string },
): void {
  planner.field({ field: "label", kindOf: type, text: "of kind" });
  planner.field({ field: "names", kindOf: type, name: kind, of: "kind" });
}

/** Plans a range: its mode, then a socket for each of the ends it holds when fixed. */
function planRange(planner: Planner, key: string): void {
  const names = rangeNames(key);
  planner.field({ field: "dropdown", name: names.mode, options: RANGE_OPTIONS });
  planner.input(names.min, "value");
  planner.field({ field: "label", text: "to" });
  planner.input(names.max, "value");
}

/** Plans the fields and inputs one member draws. */
function planMember(planner: Planner, key: string, member: Member, extra: BlockExtra): void {
  switch (member.m) {
    case "body": {
      planner.input(key, "statement", [STATEMENT_CHECK]);
      break;
    }
    case "stack": {
      planner.input(key, "statement", [member.check]);
      break;
    }
    case "value": {
      if (member.optional === true && !present(extra, key)) {
        planner.drop();
      } else {
        planner.input(key, "value", socketCheck(member));
      }
      break;
    }
    case "setting": {
      planner.input(key, "value");
      break;
    }
    case "values": {
      planner.head(key, "dummy");
      for (let index = 0; index < count(extra, key, member.start); index++) {
        planner.input(itemName(key, index), "value", socketCheck(member));
      }
      break;
    }
    case "clauses": {
      planner.input(headName(key), "dummy");
      for (let index = 0; index < count(extra, key, 1); index++) {
        const names = clauseNames(index);
        planner.field({ field: "label", text: index === 0 ? "if" : "else if" });
        planner.input(names.when, "value", CONDITION_CHECK);
        planner.input(names.body, "statement", [STATEMENT_CHECK]);
      }
      break;
    }
    case "fieldValues": {
      // Each field set starts a row of its own, as a list of settings reads down the page rather than across it.
      planner.head(key, "endRow");
      for (let index = 0; index < count(extra, key, 0); index++) {
        const names = fieldValueNames(index);
        planner.field({ field: "label", text: "with" });
        planner.field({ field: "text", name: names.field });
        planner.field({ field: "label", text: "=" });
        planner.input(names.value, "value");
        planner.input(endName(names.value), "endRow");
      }
      break;
    }
    case "bodies": {
      planner.head(key, "endRow");
      for (let index = 0; index < count(extra, key, 0); index++) {
        const names = bodyNames(key, index);
        planner.field({ field: "text", name: names.name });
        planner.field({ field: "label", text: "a" });
        planner.field({ field: "dropdown", name: names.kind, options: BODY_KIND_OPTIONS });
        planner.field({ field: "label", text: "at" });
        planner.field({ field: "number", name: names.au });
        planner.field({ field: "label", text: "au, angle" });
        planner.field({ field: "number", name: names.angle });
        planner.field({ field: "label", text: "turning" });
        planner.field({ field: "number", name: names.speed });
        planner.input(endName(itemName(key, index)), "endRow");
      }
      break;
    }
    case "ledgers": {
      planner.head(key, "endRow");
      for (let index = 0; index < count(extra, key, 0); index++) {
        const names = ledgerNames(key, index);
        planner.field({ field: "names", name: names.fromKind, of: "kind" });
        planner.field({ field: "names", name: names.fromField, of: "field" });
        planner.field({ field: "label", text: "with" });
        planner.field({ field: "names", name: names.toKind, of: "kind" });
        planner.field({ field: "names", name: names.toField, of: "field" });
        planner.input(endName(itemName(key, index)), "endRow");
      }
      break;
    }
    case "fieldRef": {
      const names = fieldRefNames(key);
      planner.field({ field: "names", name: names.kind, of: "kind", optional: true });
      planner.field({ field: "names", name: names.field, of: "field", optional: true });
      planner.input(endName(key), "endRow");
      break;
    }
    case "fieldReporters": {
      planner.head(key, "endRow");
      for (let index = 0; index < count(extra, key, 0); index++) {
        const names = fieldReporterNames(key, index);
        planner.field({ field: "names", name: names.kind, of: "kind" });
        planner.field({ field: "names", name: names.field, of: "field" });
        planner.field({ field: "label", text: "from" });
        planner.field({ field: "names", name: names.reporter, of: "routine" });
        planner.input(endName(itemName(key, index)), "endRow");
      }
      break;
    }
    case "name": {
      planner.field(
        member.of === undefined
          ? { field: "text", name: key }
          : {
              field: "names",
              name: key,
              of: member.of,
              ...(member.optional === true ? { optional: true } : {}),
            },
      );
      break;
    }
    case "text": {
      planner.field({ field: "text", name: key });
      break;
    }
    case "choiceValue": {
      const names = choiceValueNames(key);
      planner.field({ field: "dropdown", name: names.type, options: CHOICE_TYPES });
      planner.field({ field: "text", name: names.value });
      break;
    }
    case "choiceValues": {
      planner.head(key, "endRow");
      for (let index = 0; index < count(extra, key, 0); index++) {
        const names = choiceValueNames(itemName(key, index));
        planner.field({ field: "dropdown", name: names.type, options: CHOICE_TYPES });
        planner.field({ field: "text", name: names.value });
        planner.input(endName(itemName(key, index)), "endRow");
      }
      break;
    }
    case "routineParams": {
      planner.head(key, "endRow");
      for (let index = 0; index < count(extra, key, 0); index++) {
        const names = routineParamNames(key, index);
        planner.field({ field: "text", name: names.name });
        planner.field({ field: "label", text: "a" });
        planner.field({ field: "dropdown", name: names.type, options: ROUTINE_PARAM_TYPES });
        planKind(planner, names);
        planner.input(endName(itemName(key, index)), "endRow");
      }
      break;
    }
    case "routineResult": {
      const names = routineResultNames(key);
      planner.field({ field: "dropdown", name: names.type, options: ROUTINE_RESULT_TYPES });
      planKind(planner, names);
      break;
    }
    case "agentColour": {
      const names = agentColourNames(key);
      planner.field({ field: "dropdown", name: names.by, options: COLOUR_BY });
      planner.field({ field: "label", text: "class" });
      planner.field({ field: "number", name: names.class });
      planner.field({ field: "label", text: "field" });
      planner.field({ field: "names", name: names.field, of: "field" });
      planner.field({ field: "label", text: "in" });
      planner.field({ field: "dropdown", name: names.palette, options: PALETTE_OPTIONS });
      planner.field({ field: "label", text: "over" });
      planRange(planner, agentRangeKey(key));
      planner.input(endName(key), "endRow");
      break;
    }
    case "agentHeading": {
      planner.head(key, "endRow");
      for (let index = 0; index < count(extra, key, 0); index++) {
        planner.field({ field: "names", name: itemName(key, index), of: "field" });
        planner.input(endName(itemName(key, index)), "endRow");
      }
      break;
    }
    case "agentSize": {
      const names = agentSizeNames(key);
      planner.field({ field: "dropdown", name: names.by, options: SIZE_BY });
      planner.field({ field: "label", text: "field" });
      planner.field({ field: "names", name: names.field, of: "field" });
      planner.field({ field: "label", text: "over" });
      planRange(planner, agentRangeKey(key));
      break;
    }
    case "number": {
      planner.field({ field: "number", name: key });
      break;
    }
    case "option": {
      planner.field({
        field: "dropdown",
        name: key,
        options:
          member.optional === true ? [["default", ABSENT], ...member.options] : member.options,
      });
      break;
    }
    case "flag": {
      planner.field({
        field: "dropdown",
        name: key,
        options: [
          [member.labels[0], FLAG.false],
          [member.labels[1], FLAG.true],
        ],
      });
      break;
    }
    case "mark": {
      planner.field({
        field: "dropdown",
        name: key,
        options: [
          [member.labels[0], ABSENT],
          [member.labels[1], FLAG.true],
        ],
      });
      break;
    }
    case "range": {
      planRange(planner, key);
      break;
    }
    case "const": {
      break;
    }
  }
}

/**
 * The inputs of a block in order, each with the fields drawn before it, for the extra state it holds: lists draw as many items as it counts and an optional socket draws only when present. The block editor builds a block from this, and on a change of extra state adds and removes only the inputs that differ, so the blocks in the others stay.
 * @param spec - The block's spec.
 * @param extra - Its extra state.
 * @returns The inputs.
 */
export function planBlock(spec: BlockSpec, extra: BlockExtra): readonly InputPlan[] {
  const planner = new Planner();
  if (spec.type === "motes_number") {
    planner.field({ field: "number", name: "value" });
  }
  // The setup of a tier after the first says which tier it sets up; the model's own says nothing.
  if (spec.type === "motes_setup" && extra.tier !== undefined) {
    planner.field({ field: "label", text: `for tier ${extra.tier}` });
  }
  for (const part of messageParts(spec.message)) {
    if ("text" in part) {
      planner.field({ field: "label", text: part.text });
    } else {
      const member = spec.members[part.member];
      if (member === undefined) {
        throw new Error(`${spec.type} shows ${part.member}, which it has no member for`);
      }
      planMember(planner, part.member, member, extra);
    }
  }
  planner.finish();
  for (const section of SECTIONS[spec.type] ?? []) {
    planner.field({ field: "label", text: section.label });
    planner.input(section.key, "statement", [section.check]);
  }

  return planner.inputs;
}

/** The block types of the shadows of setting slots, by setting. */
export const SETTING_TYPES = {
  edge: "motes_setting_edge",
  neighbourhood: "motes_setting_neighbourhood",
} as const;

/** The setting shadows as block specs: one dropdown each. */
export const SETTING_SPECS: readonly BlockSpec[] = Object.entries(SETTING_TYPES).map(
  ([setting, type]) => ({
    members: {},
    message: "",
    shape: { as: "value" },
    tooltip:
      setting === "edge" ? "What happens at the grid's edge." : "Which patches are neighbours.",
    type,
  }),
);

/** The name of the one field of a setting shadow. */
export const SETTING_FIELD = "value";

/**
 * The options of a setting shadow by its type.
 * @param type - A setting shadow's type.
 * @returns Its options, or undefined for any other type.
 */
export function settingOptions(type: string): Options | undefined {
  if (type === SETTING_TYPES.edge) {
    return SETTING_OPTIONS.edge;
  }
  if (type === SETTING_TYPES.neighbourhood) {
    return SETTING_OPTIONS.neighbourhood;
  }

  return undefined;
}

/**
 * Whether a maths function takes two numbers, so its block shows a second socket.
 * @param fn - The function's name.
 * @returns Whether it does.
 */
export function takesTwo(fn: string): boolean {
  return BINARY_MATH.some((binary) => binary === fn);
}
