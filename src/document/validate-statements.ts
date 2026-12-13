import { RESERVED_IDENTIFIERS } from "./identifiers.ts";
import { draws } from "./print-context.ts";
import {
  asAgentMote,
  asCondition,
  asList,
  asMote,
  asNumber,
  expression,
} from "./validate-expressions.ts";
import {
  NUMBER,
  Scope,
  describe,
  equal,
  fieldNamed,
  isMe,
  kindNamed,
  same,
} from "./validate-context.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { Expression, Statement, StatementKind, StatementNode } from "./schema.ts";
import type { Binding, Context, Ty } from "./validate-context.ts";

// Statements.

function declareLocal(name: string, binding: Binding, path: DocumentPath, c: Context): void {
  if (RESERVED_IDENTIFIERS.includes(name)) {
    c.report(path, "reserved-identifier", `${name} is a reserved name.`);
  }
  if (c.scope.lookup(name) !== undefined || c.model.params.has(name) || c.model.kinds.has(name)) {
    c.report(
      path,
      "redeclared-local",
      `${name} is already a local in scope, a parameter or a kind.`,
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
): type is Exclude<Ty, { readonly t: "condition" | "list" }> {
  if (type === undefined) {
    return false;
  }
  if (type.t === "condition" || type.t === "list") {
    c.report(
      path,
      "type-mismatch",
      `A local holds a number, a mote or a position, never a ${describe(type)}.`,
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
    if (field?.t === "conserved") {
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

type StatementHandler<K extends StatementKind> = (
  node: StatementNode<K>,
  path: DocumentPath,
  c: Context,
) => void;

/** How each kind of statement is checked. The mapped type makes this table exactly the kinds the schema defines. */
const statementHandlers: { readonly [K in StatementKind]: StatementHandler<K> } = {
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
  each: (node, path, c) => {
    const list = asList(node.list, [...path, "list"], c, "The list");
    const scope = new Scope(c.scope);
    if (list !== undefined) {
      declareLocal(
        node.var,
        { mutable: false, type: { kind: list.kind, t: "mote" } },
        [...path, "var"],
        { ...c, scope },
      );
    }
    body(node.body, [...path, "body"], c, scope);
  },
  if: (node, path, c) => {
    node.clauses.forEach((clause, index) => {
      const at = [...path, "clauses", index];
      asCondition(clause.when, [...at, "when"], c, "The condition");
      body(clause.body, [...at, "body"], c, new Scope(c.scope));
    });
    body(node.otherwise, [...path, "otherwise"], c, new Scope(c.scope));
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
    if (typeof node.count === "number" && (!Number.isInteger(node.count) || node.count < 0)) {
      c.report(
        [...path, "count"],
        "repeat-count",
        `The count ${String(node.count)} is not a non-negative integer.`,
      );
    }
    const scope = new Scope(c.scope);
    declareLocal(node.var, { mutable: false, type: NUMBER }, [...path, "var"], { ...c, scope });
    body(node.body, [...path, "body"], c, scope);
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
  spawn: (node, path, c) => {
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
  transfer: (node, path, c) => {
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    if (kind !== undefined) {
      const field = fieldNamed(kind, node.field, [...path, "field"], c);
      if (field !== undefined && field.t !== "conserved") {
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

/** Where something goes: a position, or a patch, which stands for its centre. */
function place(node: Expression, path: DocumentPath, c: Context): void {
  const type = expression(node, path, c);
  if (type === undefined || type.t === "position") {
    return;
  }
  if (type.t === "mote" && c.model.kinds.get(type.kind)?.patch === true) {
    return;
  }
  c.report(path, "type-mismatch", `A place is a position or a patch, not a ${describe(type)}.`);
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
  run(node.k, node, path, c);
}
