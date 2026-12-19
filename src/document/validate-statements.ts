import { RESERVED_IDENTIFIERS } from "./identifiers.ts";
import { MAX_LOOP_COUNT, MAX_LOOP_DEPTH, MAX_LOOP_PRODUCT } from "./loop-bounds.ts";
import { draws } from "./print-context.ts";
import {
  asAgentMote,
  asCondition,
  asMote,
  asNumber,
  checkCall,
  expression,
} from "./validate-expressions.ts";
import {
  NUMBER,
  NUMBERS,
  Scope,
  describe,
  equal,
  expect,
  fieldNamed,
  isMe,
  kindNamed,
  same,
} from "./validate-context.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { Field } from "./schema.ts";
import type { Expression, Statement, StatementKind, StatementNode } from "./schema-nodes.ts";
import type { Binding, Context, LoopNest, Ty } from "./validate-context.ts";

// Statements.

/**
 * Whether a field is conserved: declared so, or generated with the exponent of a quantum.
 * @param field - The field.
 * @returns True when only a transfer, a coupling's ledger and the setup change it.
 */
function isConserved(field: Field): boolean {
  return field.t === "conserved" || (field.t === "generated" && field.exp !== undefined);
}

/**
 * The nest of a loop's body, reporting the loop when it is the first of its nest to go past a bound.
 * @param c - The context outside the loop.
 * @param path - Where the loop is.
 * @param passes - The passes the loop's constant count or guard allows, 1 when its count is not constant.
 * @returns The nest inside the loop.
 */
function enter(c: Context, path: DocumentPath, passes: number): LoopNest {
  const inside = { depth: c.nest.depth + 1, product: c.nest.product * passes };
  const withinBounds = (nest: LoopNest): boolean =>
    nest.depth <= MAX_LOOP_DEPTH && nest.product <= MAX_LOOP_PRODUCT;
  if (withinBounds(c.nest) && !withinBounds(inside)) {
    c.report(
      path,
      "loop-nesting",
      `Loops nest at most ${String(MAX_LOOP_DEPTH)} deep, and the constant counts and guards of nested loops multiply to at most ${String(MAX_LOOP_PRODUCT)}; this loop makes ${String(inside.depth)} deep and ${String(inside.product)}.`,
    );
  }

  return inside;
}

/**
 * Declares a local, or reports that its name is reserved or already taken.
 * @param name - The local's name.
 * @param binding - Its type and whether it may be assigned.
 * @param path - Where the name is written.
 * @param c - The context, whose scope takes the local.
 */
export function declareLocal(name: string, binding: Binding, path: DocumentPath, c: Context): void {
  if (RESERVED_IDENTIFIERS.includes(name)) {
    c.report(path, "reserved-identifier", `${name} is a reserved name.`);
  }
  if (
    c.scope.lookup(name) !== undefined ||
    c.model.params.has(name) ||
    c.model.kinds.has(name) ||
    c.model.routines.has(name)
  ) {
    c.report(
      path,
      "redeclared-local",
      `${name} is already a local in scope, a parameter, a kind or a routine.`,
    );

    return;
  }
  c.scope.bind(name, binding);
}

export function body(
  statements: readonly Statement[],
  path: DocumentPath,
  c: Context,
  scope: Scope,
): void {
  const inner: Context = { ...c, scope };
  statements.forEach((step, index) => {
    statement(step, [...path, index], inner);
    commentForm(step, statements[index + 1], [...path, index], c);
  });
}

/** Whether a statement has a blank line before it, which a comment block before it needs to stay a block. */
function separated(step: Statement): boolean {
  return (step.trivia?.b ?? 0) > 0;
}

/** Checks that a comment block reads back as a comment block: it carries only blank lines before it, and a non-comment block that follows it directly (through any comments that follow it directly) is not the one it would be read as the comment line of. */
function commentForm(
  step: Statement,
  next: Statement | undefined,
  path: DocumentPath,
  c: Context,
): void {
  if (step.k !== "comment") {
    return;
  }
  if (step.trivia?.c !== undefined || step.trivia?.t !== undefined) {
    c.report(
      [...path, "trivia"],
      "comment-form",
      "A comment block carries only blank lines before it; its own text is the comment.",
    );
  }
  if (next !== undefined && next.k !== "comment" && !separated(next)) {
    c.report(
      path,
      "comment-form",
      "A comment block directly above another block would read back as that block's comment line; put a blank line before the block, or write the text as the block's comment line.",
    );
  }
}

/** Whether a set writes the field it reads from the same mote plus an amount, which is a change block. */
function isChange(node: StatementNode<"set">): boolean {
  const { value } = node;

  return (
    typeof value === "object" &&
    value.k === "arith" &&
    value.op === "+" &&
    typeof value.a === "object" &&
    value.a.k === "of" &&
    value.a.field === node.field &&
    equal(value.a.mote, node.mote) &&
    !draws(node.mote)
  );
}

function storable(
  type: Ty | undefined,
  path: DocumentPath,
  c: Context,
): type is Exclude<Ty, { readonly t: "condition" }> {
  if (type === undefined) {
    return false;
  }
  if (type.t === "condition") {
    c.report(
      path,
      "type-mismatch",
      `A local holds a number, a list of numbers, a mote, a list of motes or a position, never a ${describe(type)}.`,
    );

    return false;
  }

  return true;
}

function writeTarget(
  node: { readonly field: string; readonly mote: Expression; readonly value: Expression },
  path: DocumentPath,
  c: Context,
): void {
  const mote = asMote(node.mote, [...path, "mote"], c, "The mote");
  const kind = mote === undefined ? undefined : c.model.kinds.get(mote.kind);
  if (kind !== undefined) {
    const field = fieldNamed(kind, node.field, [...path, "field"], c);
    if (field !== undefined && isConserved(field) && c.mode !== "setup") {
      c.report(
        [...path, "field"],
        "conserved-write",
        `${node.field} is conserved, so it changes only through a transfer.`,
      );
    }
  }
  if (c.mode === "sync" && !isMe(node.mote)) {
    c.report(
      [...path, "mote"],
      "sequential-only",
      "A rule that runs all motes at once writes only the visited mote; use a sequential rule to write to another.",
    );
  }
  asNumber(node.value, [...path, "value"], c, "The value written");
}

/** Checks that a statement changes a local that holds a list of numbers. */
function numbersLocal(name: string, path: DocumentPath, c: Context): void {
  const binding = c.scope.lookup(name);
  if (binding === undefined) {
    c.report(
      [...path, "name"],
      "unknown-local",
      `The local ${name} is not declared in this block or one around it.`,
    );
  } else if (!same(binding.type, NUMBERS)) {
    c.report(
      [...path, "name"],
      "type-mismatch",
      `${name} is a ${describe(binding.type)}, and only a list of numbers is changed here.`,
    );
  }
}

/** The statements that change the world, which a metric never runs. */
const WRITING: ReadonlySet<StatementKind> = new Set<StatementKind>([
  "change",
  "clearDrawing",
  "die",
  "move",
  "penColour",
  "penDown",
  "penUp",
  "penWidth",
  "set",
  "spawn",
  "transfer",
]);

/**
 * Checks the mote whose pen a statement changes: any mote in the setup, the visited one in a rule, as the model API allows.
 * @param mote - The mote.
 * @param path - The statement's path.
 * @param c - The context.
 */
function penOf(mote: Expression, path: DocumentPath, c: Context): void {
  asMote(mote, [...path, "mote"], c, "The mote");
  if (c.visited !== undefined && !isMe(mote)) {
    c.report(
      [...path, "mote"],
      "pen-mote",
      "A rule changes the pen of the mote it visits only; the setup changes any mote's.",
    );
  }
}

type StatementHandler<K extends StatementKind> = (
  node: StatementNode<K>,
  path: DocumentPath,
  c: Context,
) => void;

/** How each kind of statement is checked. The mapped type makes this table exactly the kinds the schema defines. */
const statementHandlers: { readonly [K in StatementKind]: StatementHandler<K> } = {
  append: (node, path, c) => {
    const binding = c.scope.lookup(node.name);
    if (binding === undefined) {
      c.report(
        [...path, "name"],
        "unknown-local",
        `The local ${node.name} is not declared in this block or one around it.`,
      );
      asNumber(node.value, [...path, "value"], c, "The element");
    } else if (binding.type.t === "list") {
      const mote = asMote(node.value, [...path, "value"], c, "The element");
      if (mote !== undefined && mote.kind !== binding.type.kind) {
        c.report(
          [...path, "value"],
          "kind-mismatch",
          `${node.name} holds motes of ${binding.type.kind}, and the element is of ${mote.kind}.`,
        );
      }
    } else if (binding.type.t === "numbers") {
      asNumber(node.value, [...path, "value"], c, "The element");
    } else {
      c.report(
        [...path, "name"],
        "type-mismatch",
        `${node.name} is a ${describe(binding.type)}, and only a list of numbers or of motes is appended to.`,
      );
    }
  },
  assign: (node, path, c) => {
    const binding = c.scope.lookup(node.name);
    const value = expression(node.value, [...path, "value"], c);
    if (binding === undefined) {
      c.report(
        [...path, "name"],
        "unknown-local",
        `The local ${node.name} is not declared in this block or one around it.`,
      );
    } else if (!binding.mutable) {
      c.report(
        [...path, "name"],
        "immutable-local",
        `${node.name} is a loop variable and is never assigned.`,
      );
    } else if (value !== undefined && !same(binding.type, value)) {
      c.report(
        [...path, "value"],
        "type-mismatch",
        `${node.name} is a ${describe(binding.type)}, not a ${describe(value)}.`,
      );
    }
  },
  break: (_node, path, c) => {
    if (c.nest.depth === 0) {
      c.report(path, "loop-control", "A break is inside a loop of the same body.");
    }
  },
  bump: (node, path, c) => {
    const binding = c.scope.lookup(node.name);
    asNumber(node.value, [...path, "value"], c, "The amount");
    if (binding === undefined) {
      c.report(
        [...path, "name"],
        "unknown-local",
        `The local ${node.name} is not declared in this block or one around it.`,
      );
    } else if (!binding.mutable) {
      c.report(
        [...path, "name"],
        "immutable-local",
        `${node.name} is a loop variable and is never assigned.`,
      );
    } else if (binding.type.t !== "number") {
      c.report(
        [...path, "name"],
        "type-mismatch",
        `${node.name} is a ${describe(binding.type)}, and only a number is changed by an amount.`,
      );
    }
  },
  change: (node, path, c) => {
    writeTarget(node, path, c);
  },
  comment: () => undefined,
  continue: (_node, path, c) => {
    if (c.nest.depth === 0) {
      c.report(path, "loop-control", "A continue is inside a loop of the same body.");
    }
  },
  clearDrawing: (node, path, c) => {
    penOf(node.mote, path, c);
  },
  penColour: (node, path, c) => {
    penOf(node.mote, path, c);
    asNumber(node.colour, [...path, "colour"], c, "The pen's colour");
  },
  penDown: (node, path, c) => {
    penOf(node.mote, path, c);
  },
  penUp: (node, path, c) => {
    penOf(node.mote, path, c);
  },
  penWidth: (node, path, c) => {
    penOf(node.mote, path, c);
    asNumber(node.width, [...path, "width"], c, "The pen's width");
  },
  die: (node, path, c) => {
    asAgentMote(node.mote, [...path, "mote"], c, "The mote");
    if (c.mode === "sync" && !isMe(node.mote)) {
      c.report(
        [...path, "mote"],
        "sequential-only",
        "A rule that runs all motes at once removes only the visited mote; use a sequential rule to remove another.",
      );
    }
  },
  emit: (node, path, c) => {
    if (c.visited === undefined || c.mode === "setup") {
      c.report(
        path,
        "signal-place",
        "A signal is emitted only in a rule, from the cell it visits.",
      );
    }
    asNumber(node.channel, [...path, "channel"], c, "The channel");
    asNumber(node.kind, [...path, "kind"], c, "The signal's kind");
    asNumber(node.source, [...path, "source"], c, "The cell it leaves");
    asNumber(node.target, [...path, "target"], c, "The cell it reaches");
    asNumber(node.arrives, [...path, "arrives"], c, "The tick it arrives");
    asNumber(node.value, [...path, "value"], c, "The value it carries");
  },
  each: (node, path, c) => {
    const list = expression(node.list, [...path, "list"], c);
    const scope = new Scope(c.scope);
    if (list?.t === "list" || list?.t === "numbers") {
      declareLocal(
        node.var,
        { mutable: false, type: list.t === "list" ? { kind: list.kind, t: "mote" } : NUMBER },
        [...path, "var"],
        { ...c, scope },
      );
    } else {
      expect(list, "list", c, { path: [...path, "list"], what: "The list" });
    }
    body(node.body, [...path, "body"], { ...c, nest: enter(c, path, 1) }, scope);
  },
  focus: (node, path, c) => {
    if (c.mode !== "setup" || c.coupling || c.metric || c.visited !== undefined) {
      c.report(path, "focus-place", "A focus region is added only in a setup, to its own tier.");
    }
    asNumber(node.id, [...path, "id"], c, "The region's number");
    asNumber(node.at, [...path, "at"], c, "Its centre");
    asNumber(node.radius, [...path, "radius"], c, "Its radius");
  },
  if: (node, path, c) => {
    node.clauses.forEach((clause, index) => {
      const at = [...path, "clauses", index];
      asCondition(clause.when, [...at, "when"], c, "The condition");
      body(clause.body, [...at, "body"], c, new Scope(c.scope));
    });
    body(node.otherwise, [...path, "otherwise"], c, new Scope(c.scope));
  },
  invoke: (node, path, c) => {
    checkCall(node, path, c, "procedure");
  },
  let: (node, path, c) => {
    const value = expression(node.value, [...path, "value"], c);
    declareLocal(
      node.name,
      { mutable: true, type: storable(value, [...path, "value"], c) ? value : NUMBER },
      [...path, "name"],
      c,
    );
  },
  move: (node, path, c) => {
    if (c.visited === undefined) {
      c.report(path, "no-visited-mote", "Only a rule has a visited mote to move.");
    } else if (c.visited.patch) {
      c.report(path, "wrong-kind-class", `${c.visited.id} is a patches kind and does not move.`);
    }
    place(node.to, [...path, "to"], c);
  },
  repeat: (node, path, c) => {
    asNumber(node.count, [...path, "count"], c, "The count");
    const constant = typeof node.count === "number" ? node.count : undefined;
    if (
      constant !== undefined &&
      (!Number.isInteger(constant) || constant < 0 || constant > MAX_LOOP_COUNT)
    ) {
      c.report(
        [...path, "count"],
        "repeat-count",
        `The count ${String(constant)} is not a whole number from 0 to ${String(MAX_LOOP_COUNT)}.`,
      );
    }
    const scope = new Scope(c.scope);
    declareLocal(node.var, { mutable: false, type: NUMBER }, [...path, "var"], { ...c, scope });
    body(
      node.body,
      [...path, "body"],
      { ...c, nest: enter(c, path, Math.max(constant ?? 1, 1)) },
      scope,
    );
  },
  repeatUntil: (node, path, c) => {
    asCondition(node.until, [...path, "until"], c, "The condition");
    const scope = new Scope(c.scope);
    declareLocal(node.var, { mutable: false, type: NUMBER }, [...path, "var"], { ...c, scope });
    body(node.body, [...path, "body"], { ...c, nest: enter(c, path, node.limit) }, scope);
  },
  set: (node, path, c) => {
    writeTarget(node, path, c);
    if (isChange(node)) {
      c.report(
        path,
        "change-form",
        `A write of ${node.field} to itself plus an amount is a change block, not a set block.`,
      );
    }
  },
  setItem: (node, path, c) => {
    numbersLocal(node.name, path, c);
    asNumber(node.index, [...path, "index"], c, "The index");
    asNumber(node.value, [...path, "value"], c, "The element");
  },
  spawn: (node, path, c) => {
    if (c.coupling) {
      c.report(
        path,
        "coupling-effect",
        "A coupling never spawns: it moves values between its tiers.",
      );
    }
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    if (kind?.patch === true) {
      c.report(
        [...path, "kind"],
        "wrong-kind-class",
        `${kind.id} is a patches kind, and only agents are spawned.`,
      );
    }
    const seen = new Set<string>();
    node.fields.forEach((entry, index) => {
      const at = [...path, "fields", index];
      if (seen.has(entry.field)) {
        c.report([...at, "field"], "duplicate-name", `The field ${entry.field} is given twice.`);
      }
      seen.add(entry.field);
      if (kind !== undefined) {
        fieldNamed(kind, entry.field, [...at, "field"], c);
      }
      asNumber(entry.value, [...at, "value"], c, "The value");
    });
    place(node.at, [...path, "at"], c);
  },
  stop: (_node, path, c) => {
    if (c.returns) {
      c.report(
        path,
        "stop-position",
        "A metric and a reporter give a value, so a stop ends nothing there.",
      );
    }
  },
  watermark: (node, path, c) => {
    if (!c.coupling) {
      c.report(path, "watermark-place", "A watermark is recorded only in a coupling.");
    }
    kindNamed(node.kind, [...path, "kind"], c);
    asNumber(node.cell, [...path, "cell"], c, "The cell");
    asNumber(node.tick, [...path, "tick"], c, "The tick");
  },
  transfer: (node, path, c) => {
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    if (kind !== undefined) {
      const field = fieldNamed(kind, node.field, [...path, "field"], c);
      if (field !== undefined && !isConserved(field)) {
        c.report(
          [...path, "field"],
          "transfer-field",
          `${node.field} is not conserved, and only a conserved field is transferred.`,
        );
      }
    }
    for (const end of ["from", "to"] as const) {
      const mote = asMote(node[end], [...path, end], c, "The end of a transfer");
      if (mote !== undefined && kind !== undefined && mote.kind !== kind.id) {
        c.report(
          [...path, end],
          "kind-mismatch",
          `The mote is of ${mote.kind}, and the transfer is of ${kind.id}.`,
        );
      }
    }
    asNumber(node.amount, [...path, "amount"], c, "The amount");
  },
};

/** Where something goes: a position or a list of numbers, which is held as the same coordinates, or a patch, which stands for its centre. */
function place(node: Expression, path: DocumentPath, c: Context): void {
  const type = expression(node, path, c);
  if (type === undefined || type.t === "position" || type.t === "numbers") {
    return;
  }
  if (type.t === "mote" && c.model.kinds.get(type.kind)?.patch === true) {
    return;
  }
  c.report(
    path,
    "type-mismatch",
    `A place is a position, a list of numbers or a patch, not a ${describe(type)}.`,
  );
}

function isStatementKind(key: string): key is StatementKind {
  return Object.hasOwn(statementHandlers, key);
}

/** The kinds of statement the validator has a rule for: the keys of its table, which the schema's kinds must equal. */
export const VALIDATED_STATEMENT_KINDS: readonly StatementKind[] =
  Object.keys(statementHandlers).filter(isStatementKind);

function run<K extends StatementKind>(
  kind: K,
  node: StatementNode<K>,
  path: DocumentPath,
  c: Context,
): void {
  statementHandlers[kind](node, path, c);
}

function statement(node: Statement, path: DocumentPath, c: Context): void {
  if (c.metric && WRITING.has(node.k)) {
    c.report(path, "metric-reporter", `A metric may not write, and ${node.k} does.`);
  }
  run(node.k, node, path, c);
}
