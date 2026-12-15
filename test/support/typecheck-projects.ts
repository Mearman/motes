import { posix } from "node:path";

/** A package: its directory relative to the repository root (empty for the root), its name and its scripts. */
export interface PackageScripts {
  readonly directory: string;
  readonly name: string | undefined;
  readonly scripts: Readonly<Record<string, string>>;
}

/** One `tsc` invocation a CI command reaches: the tsconfig it checks and whether the command itself forbids output. */
export interface Typecheck {
  readonly project: string;
  readonly noEmitFlag: boolean;
}

/** `pnpm [--filter <package>] [run] typecheck[:name]` at the start of a command: a script named for checking types, which emits nothing. A build that emits is not one. */
const PNPM_SCRIPT = /^pnpm(?:\s+--filter\s+(\S+))?(?:\s+run)?\s+(typecheck[\w:.-]*)/u;

/**
 * The `tsc` invocations in a script's commands.
 * @param script - A package script.
 * @param directory - The package's directory relative to the repository root.
 * @returns The tsconfig each invocation checks, relative to the repository root.
 */
function invocations(script: string, directory: string): readonly Typecheck[] {
  return script
    .split(/&&|;|\|\|/u)
    .map((segment) => segment.trim().split(/\s+/u))
    .filter((words) => words[0] === "tsc")
    .map((words) => {
      const at = words.findIndex((word) => word === "-p" || word === "--project");
      const given = at === -1 ? "." : (words[at + 1] ?? ".");
      const project = given.endsWith(".json") ? given : posix.join(given, "tsconfig.json");

      return { project: posix.join(directory, project), noEmitFlag: words.includes("--noEmit") };
    });
}

/**
 * The tsconfig files the CI commands typecheck, following each `pnpm` script they run into its `tsc` invocations.
 * @param packages - Every package of the repository.
 * @param ciCommands - The shell commands the CI workflow runs.
 * @returns Each typecheck the CI reaches.
 */
export function ciTypechecks(
  packages: readonly PackageScripts[],
  ciCommands: readonly string[],
): readonly Typecheck[] {
  return ciCommands.flatMap((command) => {
    const match = PNPM_SCRIPT.exec(command.trim());
    if (match === null) {
      return [];
    }
    const [, filter, name] = match;
    const target =
      filter === undefined
        ? packages.find((entry) => entry.directory === "")
        : packages.find((entry) => entry.name === filter);
    const script = name === undefined ? undefined : target?.scripts[name];

    return script === undefined || target === undefined
      ? []
      : invocations(script, target.directory);
  });
}

/**
 * The tracked tsconfig files no CI command typechecks.
 * @param tracked - Every tracked tsconfig, relative to the repository root.
 * @param packages - Every package of the repository.
 * @param ciCommands - The shell commands the CI workflow runs.
 * @returns The tracked tsconfig files left out of every typecheck.
 */
export function uncheckedProjects(
  tracked: readonly string[],
  packages: readonly PackageScripts[],
  ciCommands: readonly string[],
): readonly string[] {
  const checked = new Set(ciTypechecks(packages, ciCommands).map((check) => check.project));

  return tracked.filter((project) => !checked.has(project));
}
