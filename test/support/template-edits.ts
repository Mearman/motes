import { checkDocument } from "../../src/document/index.ts";
import type { MotesDocument } from "../../src/document/index.ts";
import { readAt, withValue } from "./documents.ts";
import type { Step } from "./documents.ts";

/** One kind of edit a user makes to a template, applied to the template's JSON. */
export interface TemplateEdit {
  readonly name: string;
  readonly apply: (raw: unknown) => unknown;
}

/** The statement and expression kinds whose `name` is a local variable's, as opposed to a routine's or a field's. */
const LOCAL_NAME_KINDS: readonly unknown[] = [
  "append",
  "assign",
  "bump",
  "let",
  "local",
  "setItem",
];
/** The comment the edit adds to the setup. */
export const EDIT_COMMENT = "An edit of the template, which the link must carry.";
/** The id the inserted metric takes, which no template uses. */
const INSERTED_METRIC = "inserted_metric";
/** What the renamed variable's name gains. */
export const RENAMED_SUFFIX = "_renamed";

function list(raw: unknown, key: string): readonly unknown[] {
  const found = readAt(raw, [key]);
  if (!Array.isArray(found)) {
    throw new Error(`the template's ${key} is not a list`);
  }

  return found;
}

/**
 * The first local variable a value declares, by a `let` or as a loop's variable, in document order.
 * @param value - A part of a document.
 * @returns The name, or undefined when it declares none.
 */
function firstLocal(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = firstLocal(entry);
      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const kind: unknown = Reflect.get(value, "k");
  const name: unknown = Reflect.get(value, "name");
  const loop: unknown = Reflect.get(value, "var");
  if (kind === "let" && typeof name === "string") {
    return name;
  }
  if (typeof loop === "string") {
    return loop;
  }

  return firstLocal(Object.values(value));
}

/**
 * A copy of a part of a document with one local variable renamed wherever it is declared, read or written.
 * @param value - The part.
 * @param from - The variable's name.
 * @param to - Its new name.
 * @returns The copy.
 */
function renameLocal(value: unknown, from: string, to: string): unknown {
  if (Array.isArray(value)) {
    return value.map((entry: unknown) => renameLocal(entry, from, to));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const local = LOCAL_NAME_KINDS.includes(Reflect.get(value, "k"));

  return Object.fromEntries(
    Object.entries(value).map(([key, member]: [string, unknown]) => {
      const named = (key === "var" || (key === "name" && local)) && member === from;

      return [key, named ? to : renameLocal(member, from, to)];
    }),
  );
}

/** The edits every template is put through: one of each kind a user makes in the editor, then all of them at once. */
const SINGLE_EDITS: readonly TemplateEdit[] = [
  {
    name: "a changed number",
    apply: (raw) => {
      const salt = readAt(raw, ["setup", "salt"]);
      if (typeof salt !== "number") {
        throw new Error("the template's setup has no salt");
      }

      return withValue(raw, ["setup", "salt"], salt + 1);
    },
  },
  {
    name: "a renamed variable",
    apply: (raw) => {
      // A variable is local to the setup or the rule that declares it, so it is renamed there: the setup's first, or the first a rule declares.
      const scopes: readonly (readonly Step[])[] = [
        ["setup"],
        ...list(raw, "rules").map((_, index): readonly Step[] => ["rules", index]),
      ];
      for (const scope of scopes) {
        const part = readAt(raw, scope);
        const name = firstLocal(part);
        if (name !== undefined) {
          return withValue(raw, scope, renameLocal(part, name, `${name}${RENAMED_SUFFIX}`));
        }
      }
      throw new Error("neither the template's setup nor a rule declares a variable");
    },
  },
  {
    name: "an inserted block",
    apply: (raw) => {
      const [first, ...rest] = list(raw, "metrics");
      if (typeof first !== "object" || first === null) {
        throw new Error("the template has no metric");
      }

      return withValue(raw, ["metrics"], [{ ...first, id: INSERTED_METRIC }, first, ...rest]);
    },
  },
  {
    name: "a removed block",
    apply: (raw) => withValue(raw, ["metrics"], list(raw, "metrics").slice(0, -1)),
  },
  {
    name: "a reordered rule",
    apply: (raw) => {
      const rules = list(raw, "rules");
      // A template of one rule or none has its parameters reordered instead, which moves a block as reordering rules does.
      const key = rules.length > 1 ? "rules" : "params";

      return withValue(raw, [key], list(raw, key).toReversed());
    },
  },
  {
    name: "a comment",
    apply: (raw) => {
      // A setup without comments or blank lines has no trivia, and one without comments has no lines.
      const trivia = readAt(raw, ["setup", "trivia"]);
      const lines: unknown = trivia === undefined ? undefined : readAt(trivia, ["c"]);
      const kept: readonly unknown[] = Array.isArray(lines) ? lines : [];

      return withValue(raw, ["setup", "trivia"], {
        ...(typeof trivia === "object" ? trivia : {}),
        c: [...kept, EDIT_COMMENT],
      });
    },
  },
];

export const TEMPLATE_EDITS: readonly TemplateEdit[] = [
  ...SINGLE_EDITS,
  {
    name: "every edit at once",
    apply: (raw) => SINGLE_EDITS.reduce((edited, { apply }) => apply(edited), raw),
  },
];

/**
 * An edited template's JSON, checked as a document.
 * @param edited - The JSON after the edits.
 * @param label - What the edits are called, for the error.
 * @returns The edited document.
 * @throws Error when the edits leave no valid document.
 */
function checkedEdit(edited: unknown, label: string): MotesDocument {
  const checked = checkDocument(edited);
  if (!checked.ok) {
    throw new Error(`${label} leaves no valid document: ${JSON.stringify(checked.diagnostics)}`);
  }

  return checked.document;
}

/**
 * A template's JSON with an edit applied, checked as a document.
 * @param raw - The template's JSON.
 * @param edit - The edit.
 * @returns The edited document.
 * @throws Error when the edit leaves no valid document.
 */
export function editedTemplate(raw: unknown, edit: TemplateEdit): MotesDocument {
  return checkedEdit(edit.apply(raw), edit.name);
}

/**
 * A template's JSON with edits applied one after another, checked as a document.
 * @param raw - The template's JSON.
 * @param names - The names of the edits, in the order they are applied; each is one of `TEMPLATE_EDITS`.
 * @returns The edited document.
 * @throws Error when a name is not an edit's or the edits leave no valid document.
 */
export function editedTemplateBy(raw: unknown, names: readonly string[]): MotesDocument {
  const edited = names.reduce((current, name) => {
    const edit = TEMPLATE_EDITS.find((candidate) => candidate.name === name);
    if (edit === undefined) {
      throw new Error(`no template edit is called ${name}`);
    }

    return edit.apply(current);
  }, raw);

  return checkedEdit(edited, names.join(", "));
}
