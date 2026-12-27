import { API_NAMES, importedNames, renameIdentifier } from "./print-api.ts";
import { Printer } from "./print-context.ts";
import type { Dialect, ProgramNames } from "./print-context.ts";
import type { DocumentPath } from "./diagnostics.ts";
import { tiersOf } from "./schema.ts";
import type { MotesDocument, TierView } from "./schema.ts";
import type { Span } from "./print-writer.ts";

/** What a printer produces: the program's text and, for each range of it, the node of the document it prints. */
export interface PrintedProgram {
  /** The ranges of the text that print a node, outermost first: one for each declaration, statement, expression and comment, and one with the empty path for the imports and the last line. */
  readonly spans: readonly Span[];
  /** The program, ending with a line break. */
  readonly text: string;
}

/** What a caller may choose about the program. */
export interface PrintOptions {
  /** The module the model API is imported from: `@mearman/motes-wasm/model` for TypeScript and `motes.model` for Python when absent. */
  readonly moduleSpecifier?: string;
}

const ROOT: DocumentPath = [];

/**
 * Names for what the program binds at module level beyond the document's own, none of which may equal a name the document gives, an API function in either language or a name the program binds itself.
 */
class Names {
  readonly #taken: Set<string>;

  public constructor(document: MotesDocument) {
    this.#taken = new Set([
      ...API_NAMES,
      "api",
      "build",
      "me",
      ...document.params.map((parameter) => renameIdentifier(parameter.id)),
      ...(document.constants ?? []).map((constant) => renameIdentifier(constant.id)),
      ...tiersOf(document).flatMap((tier) => [
        ...(tier.id === undefined ? [] : [renameIdentifier(tier.id)]),
        ...tier.kinds.map((kind) => renameIdentifier(kind.id)),
      ]),
      ...document.routines.map((routine) => renameIdentifier(routine.id)),
    ]);
  }

  public fresh(base: string): string {
    let name = base;
    for (let suffix = 2; this.#taken.has(name); suffix += 1) {
      name = `${base}_${String(suffix)}`;
    }
    this.#taken.add(name);

    return name;
  }
}

/**
 * The names a program binds for itself.
 * @param document - The document.
 * @returns The model's variable and the Python functions of the setup and the rules.
 */
function programNames(document: MotesDocument): ProgramNames {
  const names = new Names(document);
  const model = names.fresh(document.name.replaceAll("-", "_"));
  const functions = new Map([["setup", names.fresh("setup")]]);
  for (const tier of tiersOf(document).slice(1)) {
    if (tier.id !== undefined) {
      functions.set(`setup:${tier.path.join(".")}`, names.fresh(`${tier.id}_setup`));
    }
  }
  for (const rule of tiersOf(document).flatMap((tier) => tier.rules)) {
    functions.set(`rule:${rule.name}`, names.fresh(`${rule.name.replaceAll("-", "_")}_rule`));
  }
  for (const coupling of document.couplings ?? []) {
    const base = coupling.name.replaceAll("-", "_");
    functions.set(`down:${coupling.name}`, names.fresh(`${base}_down`));
    functions.set(`up:${coupling.name}`, names.fresh(`${base}_up`));
  }
  for (const metric of document.metrics) {
    functions.set(`metric:${metric.id}`, names.fresh(`${metric.id}_metric`));
  }

  return { functions, model };
}

function printBody(p: Printer, document: MotesDocument, dialect: Dialect): void {
  const table = dialect.declarations;
  p.trivia(undefined, ["name"], () => {
    table.model(document, p, ["name"]);
  });
  document.params.forEach((parameter, index) => {
    const path = ["params", index];
    p.trivia(parameter.trivia, path, () => {
      table.parameter(parameter, p, path);
    });
  });
  (document.constants ?? []).forEach((constant, index) => {
    const path = ["constants", index];
    p.trivia(constant.trivia, path, () => {
      table.constant(constant, p, path);
    });
  });
  const tiers = tiersOf(document);
  /** Prints each tier's member of one kind on the tier's variable; a document of one world declares its members on the model. */
  const eachTier = (print: (tier: TierView) => void): void => {
    for (const tier of tiers) {
      p.onTier(
        tier.id === undefined ? p.modelVariable : p.name(tier.id),
        tier.kinds.find((kind) => kind.patch),
        () => {
          print(tier);
        },
      );
    }
  };
  tiers.forEach((tier, index) => {
    const { id } = tier;
    if (id !== undefined) {
      const path = index === 0 ? ["tier"] : tier.path;
      p.trivia(index === 0 ? undefined : document.tiers?.[index - 1]?.trivia, path, () => {
        table.tier({ ...tier, id }, p, path);
      });
    }
  });
  eachTier((tier) => {
    p.trivia(tier.space.trivia, [...tier.path, "space"], () => {
      table.space(tier.space, p, [...tier.path, "space"]);
    });
  });
  eachTier((tier) => {
    tier.kinds.forEach((kind, index) => {
      const path = [...tier.path, "kinds", index];
      p.trivia(kind.trivia, path, () => {
        table.kind(kind, p, path);
      });
    });
  });
  document.routines.forEach((routine, index) => {
    const path = ["routines", index];
    p.trivia(routine.trivia, path, () => {
      table.routine(routine, p, path);
    });
  });
  eachTier((tier) => {
    const { setup } = tier;
    if (setup !== undefined) {
      p.trivia(setup.trivia, [...tier.path, "setup"], () => {
        table.setup(setup, p, [...tier.path, "setup"]);
      });
    }
  });
  eachTier((tier) => {
    tier.rules.forEach((rule, index) => {
      const path = [...tier.path, "rules", index];
      p.trivia(rule.trivia, path, () => {
        table.rule(rule, p, path);
      });
    });
  });
  (document.couplings ?? []).forEach((coupling, index) => {
    const path = ["couplings", index];
    p.trivia(coupling.trivia, path, () => {
      table.coupling(coupling, p, path);
    });
  });
  document.metrics.forEach((metric, index) => {
    const path = ["metrics", index];
    p.trivia(metric.trivia, path, () => {
      table.metric(metric, p, path);
    });
  });
  document.layers.forEach((layer, index) => {
    const path = ["layers", index];
    p.trivia(layer.trivia, path, () => {
      table.layer(layer, p, path);
    });
  });
  document.agentLayers.forEach((layer, index) => {
    const path = ["agentLayers", index];
    p.trivia(layer.trivia, path, () => {
      table.agentLayer(layer, p, path);
    });
  });
  const { projection } = document;
  if (projection !== undefined) {
    p.trivia(projection.trivia, ["projection"], () => {
      table.projection(projection, p, ["projection"]);
    });
  }
  p.trivia(undefined, ROOT, () => {
    p.writer.write(dialect.footer(p.modelVariable));
  });
}

function newPrinter(dialect: Dialect, document: MotesDocument): Printer {
  return new Printer(
    dialect,
    {
      kinds: new Map(
        tiersOf(document).flatMap((tier) => tier.kinds.map((kind) => [kind.id, kind])),
      ),
      patch: document.kinds.find((kind) => kind.patch),
      resultKind: (reporter) => {
        const routine = document.routines.find(({ id }) => id === reporter);

        return routine?.t === "reporter" && typeof routine.gives === "object"
          ? routine.gives.kind
          : undefined;
      },
    },
    programNames(document),
  );
}

/**
 * Prints a document as a program in one language, with the source map from the program back to the document.
 *
 * The output depends only on the document and the options: the same document gives the same bytes. The document must have passed `checkDocument`; the printers assume its names, types and modes are valid and throw when a block needs motes where there are none.
 * @param dialect - The language's tables.
 * @param document - A valid document.
 * @param options - What the caller chooses.
 * @returns The program.
 */
export function printProgram(
  dialect: Dialect,
  document: MotesDocument,
  options: Readonly<PrintOptions>,
): PrintedProgram {
  const probe = newPrinter(dialect, document);
  printBody(probe, document, dialect);
  const p = newPrinter(dialect, document);
  const lines = dialect.imports(
    importedNames(probe.used, dialect.language),
    options.moduleSpecifier ?? dialect.module,
  );
  p.writer.node(ROOT, () => {
    lines.forEach((line, index) => {
      if (index > 0) {
        p.writer.newline();
      }
      p.writer.write(line);
    });
  });
  p.writer.newline();
  p.writer.blank(1);
  printBody(p, document, dialect);

  return { spans: p.writer.spans, text: p.writer.text };
}
