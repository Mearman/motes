import { printTypeScript, tiersOf } from "@mearman/motes/document";
import type { DocumentPath, MotesDocument, Span } from "@mearman/motes/document";

/** What a traced program tells of the rule it traces as the rule runs. A step inside no visit, as a routine called by the setup or by another rule takes, is told too, and is for the listener to leave alone. */
export interface Probes {
  /**
   * The rule starts on a mote.
   * @param mote - The mote.
   */
  readonly enter: (mote: unknown) => void;
  /** The rule has finished with the mote, or failed on it. */
  readonly exit: () => void;
  /**
   * The rule threw while it was at a mote, before `exit` is told.
   * @param mote - The mote.
   */
  readonly fail: (mote: unknown) => void;
  /**
   * The program comes to a statement.
   * @param probe - The statement's number.
   */
  readonly statement: (probe: number) => void;
  /**
   * The program computes an expression.
   * @param probe - The expression's number.
   * @param value - What it gave.
   */
  readonly expression: (probe: number, value: unknown) => void;
}

/** A statement or an expression a traced program tells of. */
export interface Probe {
  /** Where it is in the document. */
  readonly path: DocumentPath;
  /** What the TypeScript view shows for it: the first line, for a statement of several. */
  readonly text: string;
}

/** A model's program that tells of the steps of one of its rules. */
export interface TracedProgram {
  readonly program: string;
  /** What each number the program tells of is. */
  readonly probes: readonly Probe[];
}

/** A rule of a document. */
export interface TraceableRule {
  readonly name: string;
  readonly path: DocumentPath;
  /** The name of the rule's tier, or undefined in a model of one world. */
  readonly tier: string | undefined;
}

/**
 * The rules of a document that can be traced: every one, in the document's order.
 * @param document - The document.
 * @returns The rules.
 */
export function rulesOf(document: MotesDocument): readonly TraceableRule[] {
  return tiersOf(document).flatMap(({ id, path, rules }) =>
    rules.map(({ name }, index) => ({ name, path: [...path, "rules", index], tier: id })),
  );
}

/**
 * The name of the tier a registered model is drawn on, which draws every layer on one: the tier of the document's first layer, a window being drawn as its ring.
 * @param document - The document that says what the registered model does.
 * @returns The name, undefined for a model of one world.
 */
function registeredTier(document: MotesDocument): string | undefined {
  const [layer] = document.layers;
  const { projection } = document;
  const id = tiersOf(document).find(({ kinds }) =>
    kinds.some((kind) => kind.id === layer?.kind),
  )?.id;

  return projection !== undefined && id === projection.window ? projection.ring : id;
}

/**
 * The rules that can come to a mote seen on a tier: the tier's own, and for a ring that a window simulates in detail the window's, whose motes are seen in the ring's segments.
 * @param document - The document.
 * @param drawn - The name of the tier, or undefined where the world names none, as in a model of one world and in a registered model.
 * @returns The rules, in the document's order.
 */
export function rulesSeenOn(
  document: MotesDocument,
  drawn: string | undefined,
): readonly TraceableRule[] {
  const { projection } = document;
  const tier = drawn ?? registeredTier(document);
  const window = projection?.ring === tier ? projection?.window : undefined;

  return rulesOf(document).filter(
    (rule) => rule.tier === tier || (window !== undefined && rule.tier === window),
  );
}

/** What a rule ends with, after its body. */
const RULE_END = "});";

/** The tags of the expressions that show their own value, as a number does, and those of the visited mote, which is the same in every step of a visit. */
const EVIDENT: ReadonlySet<unknown> = new Set(["false", "infinity", "me", "true"]);

/** The members that hold a list of statements, whose entries are therefore statements. */
const BODIES: ReadonlySet<unknown> = new Set(["body", "otherwise"]);

/** The program's part that hands what it tells to a listener. No name of a document starts with an underscore, so none is one of these. */
const TELLING = [
  "let _probes;",
  "function _listen(probes) { _probes = probes; }",
  "function _enter(mote) { _probes.enter(mote); }",
  "function _exit() { _probes.exit(); }",
  "function _fail(mote) { _probes.fail(mote); }",
  "function _statement(probe) { _probes.statement(probe); }",
  "function _expression(probe, value) { _probes.expression(probe, value); return value; }",
  "export { _listen as listen };",
  "",
].join("\n");

/** Text put into a program, before what stands at the offset. */
interface Insertion {
  readonly at: number;
  readonly text: string;
}

function startsWith(path: DocumentPath, start: DocumentPath): boolean {
  return start.length <= path.length && start.every((step, index) => path[index] === step);
}

/**
 * Whether a part of a document runs as a rule does: in its own body, or in a routine it may call.
 * @param path - The part's path.
 * @param rule - The rule's path.
 * @returns Whether it does.
 */
function runsIn(path: DocumentPath, rule: DocumentPath): boolean {
  return (
    !path.includes("trivia") &&
    (startsWith(path, [...rule, "body"]) || (path[0] === "routines" && path.length > 2))
  );
}

/** Where the member that holds an entry of a list is in the entry's path. */
const HOLDER = -2;

function isStatement(path: DocumentPath): boolean {
  return typeof path.at(-1) === "number" && BODIES.has(path.at(HOLDER));
}

function nodeAt(document: MotesDocument, path: DocumentPath): unknown {
  return path.reduce<unknown>(
    (node, step) =>
      typeof node === "object" && node !== null ? Reflect.get(node, step) : undefined,
    document,
  );
}

/**
 * Whether an expression's value is plain from its text.
 * @param node - The expression.
 * @returns Whether it is.
 */
function isEvident(node: unknown): boolean {
  return (
    typeof node === "number" ||
    (typeof node === "object" && node !== null && "k" in node && EVIDENT.has(node.k))
  );
}

/**
 * The span of a node a document's program prints.
 * @param spans - The program's spans.
 * @param path - The node's path.
 * @returns The span.
 * @throws Error when it prints nothing for the node.
 */
function spanOf(spans: readonly Span[], path: DocumentPath): Span {
  const span = spans.find((one) => one.path.length === path.length && startsWith(one.path, path));
  if (span === undefined) {
    throw new Error(`the program prints nothing for ${path.join("/")}`);
  }

  return span;
}

/**
 * The program of a document that tells of the steps of one of its rules: the TypeScript the stage runs, with a call put before each statement and around each expression of the rule and of the routines, which gives back what it is given. Nothing else changes, so its world is the untraced program's to the last bit.
 * @param document - The document.
 * @param rule - The rule's path (`rulesOf`).
 * @returns The program, and what each number it tells of is.
 */
export function tracedProgram(document: MotesDocument, rule: DocumentPath): TracedProgram {
  const { spans, text } = printTypeScript(document);
  const probed = spans.filter(
    ({ path }) => runsIn(path, rule) && !isEvident(nodeAt(document, path)),
  );
  const before: (Insertion & { readonly depth: number })[] = [];
  const after: (Insertion & { readonly depth: number })[] = [];
  for (const [probe, { end, path, start }] of probed.entries()) {
    const depth = path.length;
    if (isStatement(path)) {
      before.push({ at: start, depth, text: `_statement(${String(probe)}); ` });
    } else {
      before.push({ at: start, depth, text: `_expression(${String(probe)}, ` });
      after.push({ at: end, depth, text: ")" });
    }
  }
  const visit = spanOf(spans, rule);
  const insertions: readonly Insertion[] = [
    { at: spanOf(spans, [...rule, "name"]).end, text: " _enter(me); try {" },
    // Of the calls that open at one place the outermost opens first, and of those that end at one place the innermost ends first; what ends at a place ends before what opens there.
    ...after.toSorted((a, b) => b.depth - a.depth),
    ...before.toSorted((a, b) => a.depth - b.depth),
    {
      at: visit.end - RULE_END.length,
      text: "} catch (_error) { _fail(me); throw _error; } finally { _exit(); } ",
    },
    { at: text.length, text: TELLING },
  ].toSorted((a, b) => a.at - b.at);
  let program = "";
  let from = 0;
  for (const { at, text: inserted } of insertions) {
    program += text.slice(from, at) + inserted;
    from = at;
  }

  return {
    probes: probed.map(({ end, path, start }) => {
      const [line = ""] = text.slice(start, end).split("\n", 1);

      return { path, text: line };
    }),
    program,
  };
}
