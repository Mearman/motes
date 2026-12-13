import ts from "typescript";

/**
 * A printed TypeScript program as the JavaScript it runs as: the annotations of a routine's parameters taken out and nothing else changed.
 * @param source - The program.
 * @returns The JavaScript.
 */
export function withoutTypes(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
  }).outputText;
}
