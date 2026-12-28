/** The shape of a name the user writes (a kind, field, routine or local): lower case words joined by underscores, which is a valid identifier in TypeScript and Python alike and is printed verbatim. */
export const IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]*$/u;

/** The shape of a parameter's or a metric's name: a lower case letter then letters, digits and underscores, so camel case is allowed, as the model API allows. A parameter's name is printed as a variable, and a metric's only inside a string literal. */
export const NAME_PATTERN = /^[a-z][A-Za-z0-9_]*$/u;

/** The shape of a constant's name: a letter of either case then letters, digits and underscores, so a constant may be named `SIDE`, `sideLength` or `side_length` as people name one in either language. It is printed as a variable. */
export const CONSTANT_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/u;

/** The shape of a model or rule name: lower case words joined by hyphens, as the registered models' identifiers are. Printed only inside string literals. */
export const SLUG_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

/** Text with no line break, so one value is one line in every printed language: a JavaScript comment ends at a line feed, a carriage return, U+2028 or U+2029, so text holding any of them could carry code out of a printed comment. */
export const SINGLE_LINE_PATTERN = /^[^\n\r\u2028\u2029]*$/u;

/** What each shape of name allows, in words, and what joins the words of a name of that shape. */
const NAME_SHAPES: readonly {
  readonly joint: string;
  readonly pattern: Readonly<RegExp>;
  readonly rule: string;
}[] = [
  {
    joint: "_",
    pattern: IDENTIFIER_PATTERN,
    rule: "lower case letters, digits and underscores, starting with a letter",
  },
  {
    joint: "_",
    pattern: NAME_PATTERN,
    rule: "letters, digits and underscores, starting with a lower case letter",
  },
  {
    joint: "_",
    pattern: CONSTANT_NAME_PATTERN,
    rule: "letters, digits and underscores, starting with a letter",
  },
  {
    joint: "-",
    pattern: SLUG_PATTERN,
    rule: "lower case letters and digits in words joined by hyphens, starting with a letter",
  },
];

/** What a shape of name allows, and the name nearest to one it refused. */
export interface NameRule {
  /** The name's words in that shape, or `undefined` when the text holds none that would do. */
  readonly instead: string | undefined;
  /** What the shape allows, to follow "a name is". */
  readonly rule: string;
}

/**
 * What a shape of name allows, with a name made of the words of one it refused.
 * @param refused - The text the shape refused.
 * @param pattern - The shape, as a pattern is written out.
 * @returns The rule, or `undefined` when the pattern is no name's.
 */
export function suggestName(refused: string, pattern: string | undefined): NameRule | undefined {
  const shape = NAME_SHAPES.find(
    (candidate) => `/${candidate.pattern.source}/${candidate.pattern.flags}` === pattern,
  );
  if (shape === undefined) {
    return undefined;
  }
  const instead = refused
    .replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== "")
    .join(shape.joint);

  return { instead: shape.pattern.test(instead) ? instead : undefined, rule: shape.rule };
}

/**
 * The names a user-written identifier may not take: the words that are reserved in TypeScript or Python at statement level, the model API's functions and constructors (every one of which the printed program imports), and the names the printed program itself binds.
 */
export const RESERVED_IDENTIFIERS: readonly string[] = [
  // The visited mote and the names the printed program binds.
  "api",
  "build",
  "me",
  "model",
  // The words of either language with a capital, which only a constant's name can match, and the one type a printed program names.
  "False",
  "Infinity",
  "NaN",
  "None",
  "ReturnType",
  "True",
  // JavaScript reserved words (lower case ones that match the identifier shape).
  "arguments",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "eval",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "of",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
  // Python keywords and built-ins the printed program uses (lower case ones that match the identifier shape).
  "and",
  "as",
  "assert",
  "async",
  "def",
  "del",
  "elif",
  "except",
  "from",
  "global",
  "is",
  "lambda",
  "len",
  "list",
  "nonlocal",
  "not",
  "or",
  "pass",
  "print",
  "raise",
  // The model API's functions, constructors and field types, in both languages.
  "abs",
  "ascending",
  "ceil",
  "chance",
  "conserved",
  "coordinate",
  "cos",
  "count",
  "exp",
  "f64",
  "floor",
  "fmod",
  "hypot",
  "generated",
  "i32",
  "log",
  "max",
  "min",
  "nearest",
  "pick",
  "position",
  "pow",
  "random",
  "range",
  "seed",
  "sin",
  "spawn",
  "sqrt",
  "tick",
  "total",
  "transfer",
  "u8",
  "below",
  "without",
  "xor",
];

/** The names a field may not take, because the printed program reads them as members of a mote (`me.neighbours()`, `me.cell`) and the field would shadow the member in one language or both. */
export const RESERVED_FIELD_NAMES: readonly string[] = [
  "all",
  "best",
  "by_cell",
  "bycell",
  "cell",
  "clear_drawing",
  "cleardrawing",
  "count_where",
  "countwhere",
  "die",
  "first",
  "first_occupant",
  "firstoccupant",
  "move_to",
  "moveto",
  "near",
  "neighbours",
  "occupants",
  "occupants_at",
  "occupantsat",
  "pen_down",
  "pen_up",
  "pendown",
  "penup",
  "set_pen_colour",
  "set_pen_width",
  "setpencolour",
  "setpenwidth",
  "slot",
  "sum",
  "within",
];
