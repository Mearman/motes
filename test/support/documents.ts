import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument, DOCUMENT_VERSION } from "../../src/document/index.ts";
import type { MotesDocument } from "../../src/document/index.ts";
import type { TemplateSource } from "../../src/web/index.ts";

/** The directory of document fixtures: one subdirectory per format version that is no longer the current one, each holding documents written by that version of the library. */
export const FIXTURES = join(import.meta.dirname, "..", "fixtures", "document");

/** The template documents, one per registered model, which are the fixtures of the current format version. */
export const TEMPLATES = join(import.meta.dirname, "..", "..", "src", "models", "documents");

/** One fixture: the version that wrote it, its name and its parsed JSON. */
export interface DocumentFixture {
  readonly name: string;
  readonly raw: unknown;
  readonly version: number;
}

function parseJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);

  return parsed;
}

function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function jsonFixtures(directory: string, version: number): readonly DocumentFixture[] {
  return readdirSync(directory)
    .filter((file) => file.endsWith(".json"))
    .toSorted()
    .map((file) => ({
      name: file.slice(0, -".json".length),
      raw: parseJson(readFileSync(join(directory, file), "utf8")),
      version,
    }));
}

/**
 * Every document fixture of every format version, read from disk, so a fixture added later is covered by every test that iterates them: the old versions' directories, then the templates as the fixtures of the current version.
 * @returns The fixtures, oldest version first.
 */
export function documentFixtures(): readonly DocumentFixture[] {
  return [
    ...readdirSync(FIXTURES)
      .filter((entry) => /^v\d+$/u.test(entry))
      .toSorted()
      .flatMap((directory) => jsonFixtures(join(FIXTURES, directory), Number(directory.slice(1)))),
    ...jsonFixtures(TEMPLATES, DOCUMENT_VERSION),
  ];
}

/**
 * A current-version fixture by name.
 * @param name - The file name without its extension.
 * @param version - The format version's directory.
 * @returns The parsed JSON, of unknown shape.
 */
export function fixture(name: string, version: number): unknown {
  const found = documentFixtures().find(
    (entry) => entry.name === name && entry.version === version,
  );
  if (found === undefined) {
    throw new Error(`there is no fixture ${name} of version ${String(version)}`);
  }

  return found.raw;
}

/** A key of an object or an index of an array. */
export type Step = number | string;

/**
 * A copy of a JSON value with one value replaced, so a test can break one thing in a valid document without touching the fixture. A path ending at an index one past an array's end appends.
 * @param root - The value.
 * @param path - Keys and indices to the value to replace; empty replaces the root.
 * @param value - The replacement.
 * @returns The copy.
 */
export function withValue(root: unknown, path: readonly Step[], value: unknown): unknown {
  const [step, ...rest] = path;
  if (step === undefined) {
    return value;
  }
  if (isArray(root) && typeof step === "number") {
    const copy: unknown[] = Array.from(root);
    copy[step] = withValue(root[step], rest, value);

    return copy;
  }
  if (typeof root === "object" && root !== null && typeof step === "string") {
    return { ...root, [step]: withValue(Reflect.get(root, step), rest, value) };
  }
  throw new Error(`the path step ${String(step)} does not lead into the value`);
}

/**
 * A copy of a JSON object without one member.
 * @param root - The object.
 * @param path - Keys and indices to the member's parent.
 * @param key - The member to remove.
 * @returns The copy.
 */
export function withoutKey(root: unknown, path: readonly Step[], key: string): unknown {
  const [step, ...rest] = path;
  if (step === undefined) {
    if (typeof root !== "object" || root === null) {
      throw new Error("the value has no members");
    }

    return Object.fromEntries(Object.entries(root).filter(([name]) => name !== key));
  }

  return withValue(root, [step], withoutKey(readAt(root, [step]), rest, key));
}

/**
 * The value at a path of a JSON value.
 * @param root - The value.
 * @param path - Keys and indices.
 * @returns The value there.
 */
export function readAt(root: unknown, path: readonly Step[]): unknown {
  return path.reduce<unknown>((value, step) => {
    if (isArray(value) && typeof step === "number") {
      return value[step];
    }
    if (typeof value === "object" && value !== null && typeof step === "string") {
      return Reflect.get(value, step);
    }
    throw new Error(`the path step ${String(step)} does not lead into the value`);
  }, root);
}

function templateFile(id: string): string {
  return join(TEMPLATES, `${id}.json`);
}

/**
 * The template document of a model that has one, read from `src/models/documents` and checked.
 * @param id - The model's id.
 * @returns The template.
 * @throws Error when no model of that id has one, or it is not a valid document.
 */
export function templateOf(id: string): MotesDocument {
  const checked = checkDocument(parseJson(readFileSync(templateFile(id), "utf8")));
  if (!checked.ok) {
    throw new Error(`the template ${id} is not valid: ${JSON.stringify(checked.diagnostics)}`);
  }

  return checked.document;
}

/**
 * A template document by its model's id, as the app's own template source finds it.
 * @param id - The model's id.
 * @returns The template, or undefined when no model of that id has one.
 * @throws Error when the template is not a valid document.
 */
export const diskTemplates: TemplateSource = async (id) =>
  Promise.resolve(existsSync(templateFile(id)) ? templateOf(id) : undefined);

/**
 * A source that has no templates, so an edited document is linked whole, as a link of a model with no template is.
 * @returns Undefined for every id.
 */
export const noTemplates: TemplateSource = async () => Promise.resolve(undefined);
