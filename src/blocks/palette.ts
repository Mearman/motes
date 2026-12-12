import type ts from "typescript";

/**
 * The declarations a program is checked against, as text, so the palette needs no file system: the TypeScript library files and the modules the program may import.
 */
export interface ApiTypes {
  /** The library declaration files by file name (`lib.es2023.d.ts` and every file it references), from the `typescript` package's `lib` directory. */
  readonly libraries: Readonly<Record<string, string>>;
  /** The importable modules by absolute path, such as `/node_modules/@mearman/motes-wasm/src/index.ts`; a program imports them by paths relative to its own, or by package name from `/node_modules/<package>/`, whose `package.json` must be among them. */
  readonly modules: Readonly<Record<string, string>>;
}

/**
 * Where in which program the palette is asked for.
 */
export interface PaletteOptions {
  /** The absolute path the program is checked as, which its relative imports resolve from. Defaults to `/model.ts`. */
  readonly fileName?: string;
  /** The offset the palette offers names for. Defaults to the end of the program, where every name in scope at the top level is valid. */
  readonly position?: number;
}

/**
 * Something the palette offers: a name valid at the position and the code a block made from it holds.
 */
export interface PaletteEntry {
  readonly name: string;
  /** What the name is: `function`, `method`, `property`, `const`, `let`, `class`, `interface`, `type`, `module` and the like. */
  readonly kind: string;
  /** How the language service ranks it; entries declared nearer the position sort first. */
  readonly sortText: string;
  /** The code of the block: the name, or a call of it when it is a function or method. */
  readonly snippet: string;
  /** The syntax kind of the block made from the snippet. */
  readonly blockKind: string;
}

/**
 * A problem the type checker found in the program.
 */
export interface SourceDiagnostic {
  /** The offset of the problem's first character. */
  readonly start: number;
  /** How many characters it spans. */
  readonly length: number;
  readonly message: string;
  readonly severity: "error" | "suggestion" | "warning";
  /** Whether the program does not parse here, as opposed to a problem of types. */
  readonly syntactic: boolean;
}

/**
 * What the palette offers at a position, and the program's diagnostics.
 */
export interface Palette {
  readonly entries: readonly PaletteEntry[];
  readonly diagnostics: readonly SourceDiagnostic[];
}

/**
 * A checker of programs against one set of declarations, reused across edits so the library is parsed once.
 */
export interface PaletteService {
  /**
   * Offers the names valid at a position of a program and lists its diagnostics.
   * @param program - The program text.
   * @param options - The program's path and the position.
   * @returns The palette.
   */
  readonly paletteFor: (program: string, options?: PaletteOptions) => Promise<Palette>;
}

const DEFAULT_FILE = "/model.ts";
const LIBRARY_DIRECTORY = "/lib/";
/** The library a model is checked against: the language without the DOM, since models run in Node and in every browser alike. */
const DEFAULT_LIBRARY = "lib.es2023.d.ts";
/** The libraries a model is checked against: the language, and the disposable declarations the engine's worlds and searches implement, so a model may hold them with `using`. */
const LIBRARIES = [DEFAULT_LIBRARY, "lib.esnext.disposable.d.ts"];
const CALLABLE = new Set(["construct", "function", "local function", "method"]);
/** Kinds of entry whose type may be a function. */
const VALUE_ENTRIES = new Set(["const", "let", "local var", "parameter", "property", "var"]);
/** Kinds of entry that are syntax rather than names; the palette offers syntax as block templates instead. */
const SYNTAX_ENTRIES = new Set(["keyword"]);

type TypeScript = typeof ts;

function severityOf(
  typescript: TypeScript,
  category: ts.DiagnosticCategory,
): SourceDiagnostic["severity"] {
  if (category === typescript.DiagnosticCategory.Error) {
    return "error";
  }

  return category === typescript.DiagnosticCategory.Warning ? "warning" : "suggestion";
}

function diagnosticOf(
  typescript: TypeScript,
  diagnostic: ts.Diagnostic,
  syntactic: boolean,
): SourceDiagnostic {
  return {
    length: diagnostic.length ?? 0,
    message: typescript.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
    severity: severityOf(typescript, diagnostic.category),
    start: diagnostic.start ?? 0,
    syntactic,
  };
}

function entryOf(entry: ts.CompletionEntry, callable: boolean): PaletteEntry {
  return {
    blockKind: callable ? "CallExpression" : "Identifier",
    kind: entry.kind,
    name: entry.name,
    snippet: callable ? `${entry.name}()` : entry.name,
    sortText: entry.sortText,
  };
}

function byRank(left: PaletteEntry, right: PaletteEntry): number {
  if (left.sortText !== right.sortText) {
    return left.sortText < right.sortText ? -1 : 1;
  }
  if (left.name === right.name) {
    return 0;
  }

  return left.name < right.name ? -1 : 1;
}

/**
 * Builds a checker over a set of declarations with the TypeScript language service.
 * @param typescript - The `typescript` module.
 * @param apiTypes - The declarations.
 * @returns The service.
 */
function serviceOver(typescript: TypeScript, apiTypes: ApiTypes): PaletteService {
  const files = new Map<string, string>();
  for (const [name, text] of Object.entries(apiTypes.libraries)) {
    files.set(LIBRARY_DIRECTORY + name, text);
  }
  for (const [path, text] of Object.entries(apiTypes.modules)) {
    files.set(path, text);
  }
  let programFile = DEFAULT_FILE;
  let version = 0;
  const host: ts.LanguageServiceHost = {
    directoryExists: (directory) =>
      [...files.keys()].some((path) => path.startsWith(`${directory}/`)),
    fileExists: (path) => files.has(path),
    getCompilationSettings: () => ({
      allowImportingTsExtensions: true,
      lib: LIBRARIES,
      module: typescript.ModuleKind.ESNext,
      moduleResolution: typescript.ModuleResolutionKind.Bundler,
      noEmit: true,
      strict: true,
      target: typescript.ScriptTarget.ES2023,
    }),
    getCurrentDirectory: () => "/",
    getDefaultLibFileName: () => LIBRARY_DIRECTORY + DEFAULT_LIBRARY,
    getScriptFileNames: () => [programFile],
    getScriptSnapshot: (path) => {
      const text = files.get(path);

      return text === undefined ? undefined : typescript.ScriptSnapshot.fromString(text);
    },
    getScriptVersion: (path) => (path === programFile ? String(version) : "0"),
    readFile: (path) => files.get(path),
  };
  const service = typescript.createLanguageService(host, typescript.createDocumentRegistry());

  const check = (program: string, options: PaletteOptions): Palette => {
    programFile = options.fileName ?? DEFAULT_FILE;
    files.set(programFile, program);
    version += 1;
    const completions = service.getCompletionsAtPosition(
      programFile,
      options.position ?? program.length,
      {},
    );
    const position = options.position ?? program.length;
    const checker = service.getProgram()?.getTypeChecker();
    // A property or variable holding a function is offered as a call, like a method.
    const isCallable = (entry: ts.CompletionEntry): boolean => {
      if (CALLABLE.has(entry.kind)) {
        return true;
      }
      if (checker === undefined || !VALUE_ENTRIES.has(entry.kind)) {
        return false;
      }
      const symbol = service.getCompletionEntrySymbol(
        programFile,
        position,
        entry.name,
        entry.source,
      );

      return symbol !== undefined && checker.getTypeOfSymbol(symbol).getCallSignatures().length > 0;
    };
    const entries = (completions?.entries ?? [])
      .filter((entry) => !SYNTAX_ENTRIES.has(entry.kind))
      .map((entry) => entryOf(entry, isCallable(entry)))
      .toSorted(byRank);
    const diagnostics = [
      ...service
        .getSyntacticDiagnostics(programFile)
        .map((item) => diagnosticOf(typescript, item, true)),
      ...service
        .getSemanticDiagnostics(programFile)
        .map((item) => diagnosticOf(typescript, item, false)),
    ];

    return { diagnostics, entries };
  };

  return {
    paletteFor: async (program, options = {}) =>
      new Promise<Palette>((resolve) => {
        resolve(check(program, options));
      }),
  };
}

/** The part of a language the palette needs. */
export interface PaletteLanguage {
  readonly paletteSource: (apiTypes: ApiTypes) => Promise<PaletteService>;
}

const services = new WeakMap<ApiTypes, PaletteService>();

/**
 * Loads the TypeScript checker for a set of declarations, the palette source of the TypeScript language. TypeScript is imported here, on first use, so a page that never opens the editor never loads it; the checker is kept per set of declarations, so the library is parsed once however often the palette is asked for.
 * @param apiTypes - The declarations.
 * @returns The service.
 */
export async function loadPaletteService(apiTypes: ApiTypes): Promise<PaletteService> {
  const known = services.get(apiTypes);
  if (known !== undefined) {
    return known;
  }
  const { default: typescript } = await import("typescript");
  const service = serviceOver(typescript, apiTypes);
  services.set(apiTypes, service);

  return service;
}

/**
 * Offers the identifiers and members valid at a position of a program, from the language's palette source (for TypeScript, its language service checking against the library and the motes API), and lists the program's diagnostics for the code view.
 * @param language - The language, whose palette source is loaded on first use.
 * @param program - The program text.
 * @param apiTypes - The declarations it is checked against.
 * @param options - The program's path and the position.
 * @returns The palette.
 */
export async function paletteFor(
  language: PaletteLanguage,
  program: string,
  apiTypes: ApiTypes,
  options: PaletteOptions = {},
): Promise<Palette> {
  return (await language.paletteSource(apiTypes)).paletteFor(program, options);
}
