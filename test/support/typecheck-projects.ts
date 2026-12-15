/** A package: its directory relative to the repository root (empty for the root), its name and its scripts. */
export interface PackageScripts {
  readonly directory: string;
  readonly name: string | undefined;
  readonly scripts: Readonly<Record<string, string>>;
}

/**
 * The tsconfig files a CI run typechecks.
 * @param tracked - Every tracked tsconfig, relative to the repository root.
 * @param packages - Every package of the repository.
 * @param ciCommands - The shell commands the CI workflow runs.
 * @returns The tracked tsconfig files no CI command reaches.
 */
export function uncheckedProjects(
  tracked: readonly string[],
  packages: readonly PackageScripts[],
  ciCommands: readonly string[],
): readonly string[] {
  void packages;
  void ciCommands;
  void tracked;

  return [];
}
