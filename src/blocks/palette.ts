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
 * Which program the checker is asked about.
 */
export interface PaletteOptions {
  /** The absolute path the program is checked as, which its relative imports resolve from. Defaults to `/model.ts`. */
  readonly fileName?: string;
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
 * What the checker found in a program.
 */
export interface Palette {
  readonly diagnostics: readonly SourceDiagnostic[];
}

/**
 * A checker of programs against one set of declarations, reused across edits so the library is parsed once.
 */
export interface PaletteService {
  /**
   * Lists the diagnostics of a program.
   * @param program - The program text.
   * @param options - The program's path.
   * @returns What the checker found.
   */
  readonly paletteFor: (program: string, options?: PaletteOptions) => Promise<Palette>;
}

const DEFAULT_FILE = "/model.ts";
const LIBRARY_DIRECTORY = "/lib/";
/** The library a model is checked against: the language without the DOM, since models run in Node and in every browser alike. */
const DEFAULT_LIBRARY = "lib.es2023.d.ts";
/** The libraries a model is checked against: the language, and the disposable declarations the engine's worlds and searches implement, so a model may hold them with `using`. */
const LIBRARIES = [DEFAULT_LIBRARY, "lib.esnext.disposable.d.ts"];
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
    const diagnostics = [
      ...service
        .getSyntacticDiagnostics(programFile)
        .map((item) => diagnosticOf(typescript, item, true)),
      ...service
        .getSemanticDiagnostics(programFile)
        .map((item) => diagnosticOf(typescript, item, false)),
    ];

    return { diagnostics };
  };

  return {
    paletteFor: async (program, options = {}) =>
      new Promise<Palette>((resolve) => {
        resolve(check(program, options));
      }),
  };
}

const services = new WeakMap<ApiTypes, PaletteService>();

/**
 * Loads the TypeScript checker for a set of declarations: the language service checking against the library and the motes API. TypeScript is imported here, on first use, so a page that never opens the editor never loads it; the checker is kept per set of declarations, so the library is parsed once however often it is asked.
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
