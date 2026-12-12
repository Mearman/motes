import { printCst } from "./cst.ts";
import type { BranchNode, CstNode } from "./cst.ts";
import type {
  ApiTypes,
  Palette,
  PaletteEntry,
  PaletteOptions,
  PaletteService,
  SourceDiagnostic,
} from "./palette.ts";
import { parsePython, pythonSyntaxErrors } from "./python-cst.ts";

/** What a name of the API is. */
type MemberKind = "attribute" | "class" | "constant" | "function" | "method" | "property";

/** A name a module or a class declares in its stub, and the class its value is an instance of, when the stub says. */
interface Member {
  readonly kind: MemberKind;
  /** The class a value of the member is an instance of: the annotation of an attribute or a property, the return annotation of a function or method, the class itself for a class. */
  readonly type: string | undefined;
}

/** The names a stub declares: the module's own names, and the members of each class. */
interface Api {
  readonly names: ReadonlyMap<string, Member>;
  readonly classes: ReadonlyMap<string, ReadonlyMap<string, Member>>;
}

const STUB_EXTENSION = ".pyi";
/** The directory a stub lies in, which names its package. */
const PACKAGE_DIRECTORY = /([^/]+)\/[^/]+$/;
/** Ranks of the entries, as sort texts: the program's own names first, then the API's. */
const RANK_PROGRAM = "0";
const RANK_API = "1";
const IDENTIFIER = "identifier";
const ATTRIBUTE_ACCESS = /([A-Za-z_]\w*)\.\w*$/;
const CALLABLE = new Set<MemberKind>(["class", "function", "method"]);

function isBranch(node: CstNode | undefined, kind: string): node is BranchNode {
  return node?.type === "branch" && node.kind === kind;
}

/** The children of a branch that are not tokens or are named tokens, with the lists the tree builder added opened up. */
function parts(node: BranchNode): readonly CstNode[] {
  return node.children.flatMap((child) => (isBranch(child, "SyntaxList") ? parts(child) : [child]));
}

function textOf(node: CstNode): string {
  return node.type === "token" ? node.text : node.children.map(textOf).join("");
}

function firstName(node: BranchNode): string | undefined {
  const name = parts(node).find((child) => child.type === "token" && child.kind === IDENTIFIER);

  return name === undefined ? undefined : textOf(name);
}

/** The last dotted segment of a type annotation, such as `World` for `motes.World` or `"World"`. */
function typeName(annotation: CstNode | undefined): string | undefined {
  if (annotation === undefined) {
    return undefined;
  }
  const text = textOf(annotation).trim().replaceAll(/["']/g, "");
  const segment = /(\w+)$/.exec(text)?.[1];

  return segment === "None" ? undefined : segment;
}

/** The statements of a body or a module. */
function statementsOf(node: BranchNode): readonly CstNode[] {
  return parts(node).filter((child) => child.type === "branch");
}

function bodyOf(node: BranchNode): BranchNode | undefined {
  return parts(node).find((child): child is BranchNode => isBranch(child, "block"));
}

/** The definition a decorated definition wraps, and whether a decorator marks it a property. */
function undecorated(node: BranchNode): { readonly node: BranchNode; readonly property: boolean } {
  if (node.kind !== "decorated_definition") {
    return { node, property: false };
  }
  const inner = parts(node).find(
    (child): child is BranchNode =>
      isBranch(child, "function_definition") || isBranch(child, "class_definition"),
  );
  const property = parts(node).some(
    (child) => isBranch(child, "decorator") && textOf(child).trim() === "@property",
  );

  return { node: inner ?? node, property };
}

/** The type a function returns: the annotation after its arrow. */
function returnType(node: BranchNode): string | undefined {
  const children = parts(node);
  const arrow = children.findIndex((child) => child.type === "token" && child.kind === "'->'");

  return arrow === -1 ? undefined : typeName(children[arrow + 1]);
}

/** The name an annotated or plain assignment gives a value, and its annotation. */
function assigned(statement: BranchNode): readonly [string, CstNode | undefined] | undefined {
  const assignment = parts(statement).find((child): child is BranchNode =>
    isBranch(child, "assignment"),
  );
  if (assignment === undefined) {
    return undefined;
  }
  const [target, , annotation] = parts(assignment);
  if (target?.type !== "token" || target.kind !== IDENTIFIER) {
    return undefined;
  }
  const typed = parts(assignment).some((child) => child.type === "token" && child.kind === "':'");

  return [target.text, typed ? annotation : undefined];
}

/**
 * The names a body declares: classes, functions (methods inside a class), properties and annotated attributes or constants.
 * @param body - A module or a class body.
 * @param inClass - Whether the body is a class's.
 * @returns The names and what they are.
 */
function declared(body: BranchNode, inClass: boolean): Map<string, Member> {
  const names = new Map<string, Member>();
  for (const statement of statementsOf(body)) {
    if (statement.type !== "branch") {
      continue;
    }
    const { node, property } = undecorated(statement);
    const name = firstName(node);
    if (node.kind === "class_definition" && name !== undefined) {
      names.set(name, { kind: "class", type: name });
    } else if (node.kind === "function_definition" && name !== undefined) {
      const kind: MemberKind = inClass ? (property ? "property" : "method") : "function";
      names.set(name, { kind, type: returnType(node) });
    } else if (node.kind === "expression_statement") {
      const found = assigned(node);
      if (found !== undefined) {
        names.set(found[0], { kind: inClass ? "attribute" : "constant", type: typeName(found[1]) });
      }
    }
  }

  return names;
}

/**
 * Reads the API of a set of stubs.
 * @param stubs - The text of each stub.
 * @returns Their public names and the members of their public classes; names starting with an underscore are private and left out.
 */
function apiOf(stubs: readonly string[]): Api {
  const names = new Map<string, Member>();
  const classes = new Map<string, ReadonlyMap<string, Member>>();
  for (const stub of stubs) {
    const tree = parsePython(stub);
    if (tree.type !== "branch") {
      continue;
    }
    for (const [name, member] of declared(tree, false)) {
      if (!name.startsWith("_")) {
        names.set(name, member);
      }
    }
    for (const statement of statementsOf(tree)) {
      const { node } = statement.type === "branch" ? undecorated(statement) : { node: undefined };
      const body = node?.kind === "class_definition" ? bodyOf(node) : undefined;
      const name = node === undefined ? undefined : firstName(node);
      if (body !== undefined && name !== undefined && !name.startsWith("_")) {
        const members = [...declared(body, true)].filter(([member]) => !member.startsWith("_"));
        classes.set(name, new Map(members));
      }
    }
  }

  return { classes, names };
}

/** What a program's names stand for: the aliases of the API module, the API names imported by name, its own definitions, and the class of each name whose class can be told. */
interface Scope {
  readonly modules: ReadonlySet<string>;
  readonly own: ReadonlyMap<string, MemberKind>;
  readonly types: ReadonlyMap<string, string>;
}

function walk(node: CstNode, visit: (branch: BranchNode) => void): void {
  if (node.type === "branch") {
    visit(node);
    for (const child of node.children) {
      walk(child, visit);
    }
  }
}

/** The class a value is an instance of: a call of an API class, such as `motes.World(spec)`. */
function constructed(value: CstNode | undefined, api: Api): string | undefined {
  if (!isBranch(value, "call")) {
    return undefined;
  }
  const [callee] = parts(value);
  const name = callee === undefined ? undefined : typeName(callee);

  return name !== undefined && api.classes.has(name) ? name : undefined;
}

function scopeOf(program: CstNode, module: string, api: Api): Scope {
  const modules = new Set<string>();
  const own = new Map<string, MemberKind>();
  const types = new Map<string, string>();
  walk(program, (branch) => {
    const children = parts(branch);
    if (branch.kind === "import_statement") {
      for (const child of children) {
        const imported = isBranch(child, "aliased_import") ? parts(child) : [child];
        const [path, , alias] = imported;
        if (path !== undefined && textOf(path).trim() === module) {
          modules.add(alias === undefined ? module : textOf(alias).trim());
        }
      }
    } else if (branch.kind === "function_definition" || branch.kind === "class_definition") {
      const name = firstName(branch);
      if (name !== undefined) {
        own.set(name, branch.kind === "class_definition" ? "class" : "function");
      }
    } else if (branch.kind === "typed_parameter" || branch.kind === "typed_default_parameter") {
      const [name, , annotation] = children;
      const type = typeName(annotation);
      if (name?.type === "token" && type !== undefined && api.classes.has(type)) {
        types.set(name.text, type);
      }
    } else if (branch.kind === "assignment") {
      // `name = value` or `name: annotation = value`.
      const [target, operator, second, , fourth] = children;
      if (target?.type === "token" && target.kind === IDENTIFIER) {
        own.set(target.text, "constant");
        const annotatedType =
          operator?.type === "token" && operator.kind === "':'" ? typeName(second) : undefined;
        const type = annotatedType ?? constructed(fourth ?? second, api);
        if (type !== undefined && api.classes.has(type)) {
          types.set(target.text, type);
        }
      }
    }
  });

  return { modules, own, types };
}

function entry(
  name: string,
  member: Member,
  receiver: string | undefined,
  rank: string,
): PaletteEntry {
  const callable = CALLABLE.has(member.kind);
  const qualified = receiver === undefined ? name : `${receiver}.${name}`;
  let blockKind = IDENTIFIER;
  if (callable) {
    blockKind = "call";
  } else if (receiver !== undefined) {
    blockKind = "attribute";
  }

  return {
    blockKind,
    kind: member.kind,
    name,
    snippet: callable ? `${qualified}()` : qualified,
    sortText: rank,
  };
}

function byRank(left: PaletteEntry, right: PaletteEntry): number {
  if (left.sortText !== right.sortText) {
    return left.sortText < right.sortText ? -1 : 1;
  }
  if (left.snippet === right.snippet) {
    return 0;
  }

  return left.snippet < right.snippet ? -1 : 1;
}

/**
 * The names valid where the program is being written: after `name.`, the members of the API module or of the API class the name holds; elsewhere the program's own names and every name of the API, qualified by the module's alias.
 */
function entriesAt(program: string, position: number, scope: Scope, api: Api): PaletteEntry[] {
  const receiver = ATTRIBUTE_ACCESS.exec(program.slice(0, position))?.[1];
  if (receiver !== undefined && scope.modules.has(receiver)) {
    return [...api.names].map(([name, member]) => entry(name, member, receiver, RANK_API));
  }
  const type = receiver === undefined ? undefined : scope.types.get(receiver);
  const members = type === undefined ? undefined : api.classes.get(type);
  if (members !== undefined) {
    return [...members].map(([name, member]) => entry(name, member, receiver, RANK_API));
  }
  const own = [...scope.own].map(([name, kind]) =>
    entry(name, { kind, type: undefined }, undefined, RANK_PROGRAM),
  );
  const qualified = [...scope.modules].flatMap((alias) =>
    [...api.names].map(([name, member]) => entry(name, member, alias, RANK_API)),
  );

  return [...own, ...qualified];
}

/** Every attribute read of the program whose receiver is the API module or holds an API class, with the member it names. */
function attributeProblems(tree: CstNode, scope: Scope, api: Api): SourceDiagnostic[] {
  const problems: SourceDiagnostic[] = [];
  let offset = 0;
  const visit = (node: CstNode): void => {
    if (node.type === "token") {
      offset += node.leading.length + node.text.length;

      return;
    }
    const children = parts(node);
    const [object, , member] = children;
    if (node.kind === "attribute" && object?.type === "token" && member?.type === "token") {
      const type = scope.types.get(object.text);
      const members = scope.modules.has(object.text)
        ? api.names
        : type === undefined
          ? undefined
          : api.classes.get(type);
      const owner = scope.modules.has(object.text) ? `module ${object.text}` : type;
      if (members !== undefined && !members.has(member.text)) {
        // The member's own offset: everything printed before it in this node.
        const before = node.children.slice(0, node.children.indexOf(member)).map(printCst).join("");
        problems.push({
          length: member.text.length,
          message: `${String(owner)} has no attribute ${JSON.stringify(member.text)}`,
          severity: "error",
          start: offset + before.length + member.leading.length,
          syntactic: false,
        });
      }
    }
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(tree);

  return problems;
}

/**
 * Builds the palette of Python programs against the stubs of an API: completions from the classes, functions, methods, properties and constants the stubs declare, and diagnostics for syntax errors and for attributes the API does not have.
 * @param apiTypes - The declarations; every module whose path ends in `.pyi` is a stub of the package its directory names, such as `/motes/_motes.pyi` of `motes`.
 * @returns The service.
 */
export function pythonPaletteOver(apiTypes: ApiTypes): PaletteService {
  const stubs = Object.entries(apiTypes.modules).filter(([path]) => path.endsWith(STUB_EXTENSION));
  const packages = new Set(
    stubs.flatMap(([path]) => {
      const directory = PACKAGE_DIRECTORY.exec(path)?.[1];

      return directory === undefined ? [] : [directory];
    }),
  );
  const api = apiOf(stubs.map(([, text]) => text));

  return {
    paletteFor: async (program: string, options: PaletteOptions = {}): Promise<Palette> => {
      const position = options.position ?? program.length;
      const syntax = pythonSyntaxErrors(program);
      const tree = parsePython(program);
      const scopes = [...packages].map((name) => scopeOf(tree, name, api));
      const scope: Scope = {
        modules: new Set(scopes.flatMap((each) => [...each.modules])),
        own: new Map(scopes.flatMap((each) => [...each.own])),
        types: new Map(scopes.flatMap((each) => [...each.types])),
      };
      const entries = entriesAt(program, position, scope, api).toSorted(byRank);

      return Promise.resolve({
        diagnostics: [...syntax, ...attributeProblems(tree, scope, api)],
        entries,
      });
    },
  };
}

const services = new WeakMap<ApiTypes, PaletteService>();

/**
 * The palette source of Python: a checker of programs against the API's stubs, built once per set of declarations. It parses with the loaded Python grammar, so the language must be loaded first.
 * @param apiTypes - The declarations.
 * @returns The service.
 */
export async function loadPythonPalette(apiTypes: ApiTypes): Promise<PaletteService> {
  const service = services.get(apiTypes) ?? pythonPaletteOver(apiTypes);
  services.set(apiTypes, service);

  return Promise.resolve(service);
}
