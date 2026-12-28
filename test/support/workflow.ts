import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** The directory of `playwright.config.ts` and `package.json`, from which the browser checks are listed. */
export const ROOT = join(import.meta.dirname, "..", "..");

/** The directory of the workflow files. */
export const WORKFLOWS = join(ROOT, ".github", "workflows");

/** The one workflow file: the registries' trusted publishers name it, so every check, deployment, release and publish lives in it. */
export const WORKFLOW_FILE = "ci.yml";

/**
 * Narrows a parsed YAML value to a mapping.
 * @param value - Any parsed value.
 * @returns Whether the value is a mapping with string keys.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the jobs of the workflow, failing when the file has no `jobs` mapping of mappings.
 * @returns Each job's definition, by its identifier.
 */
export function jobs(): ReadonlyMap<string, Record<string, unknown>> {
  const workflow: unknown = parse(readFileSync(join(WORKFLOWS, WORKFLOW_FILE), "utf8"));
  if (!isRecord(workflow) || !isRecord(workflow.jobs)) {
    throw new Error(`${WORKFLOW_FILE} has no jobs mapping`);
  }
  const definitions = new Map<string, Record<string, unknown>>();
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (!isRecord(job)) {
      throw new Error(`job ${id} is not a mapping`);
    }
    definitions.set(id, job);
  }

  return definitions;
}

/**
 * The steps of a job.
 * @param id - The job's identifier.
 * @returns Each step as a mapping.
 */
export function stepsOf(id: string): Record<string, unknown>[] {
  const steps = jobs().get(id)?.steps;
  if (!Array.isArray(steps) || !steps.every(isRecord)) {
    throw new Error(`job ${id} has no steps`);
  }

  return steps;
}

export const SECONDS_PER_MINUTE = 60;

/** The most of a job's timeout a shard may be expected to take, so a runner slower than the measurements has the rest to spare: the same shard's job has taken up to about one and a third times its typical duration on a loaded shared runner, so a job expected at this share of its limit is cancelled only by a runner more than one and two thirds times slower than the measurements. */
export const BUDGET_FRACTION = 0.6;

/** The script that fails a Playwright run in which any check was skipped, reading the run's JSON report. */
export const SKIP_ASSERTION = "node scripts/assert-no-skipped-tests.ts";

/** The script that runs a check of the deployed site, which fails with the check, and passes without it when a later push's build has replaced the commit's, saying which in its output `checked`. */
const LIVE_CHECK = "node scripts/check-live-site.ts ";

/** The configuration a Playwright step runs when it names none. */
export const DEFAULT_PLAYWRIGHT_CONFIG = "playwright.config.ts";

/**
 * Whether a step's command runs Playwright's tests: `pnpm e2e` (the root's `playwright test`) or `playwright test` itself, and not an install of its browsers.
 * @param command - A step's `run`.
 * @returns Whether the command runs browser checks.
 */
export function runsPlaywright(command: string): boolean {
  return /\bpnpm e2e\b|\bplaywright test\b/u.test(command);
}

/**
 * The Playwright configuration a command runs, by its `--config` or the default.
 * @param command - A step's `run` that runs Playwright.
 * @returns The configuration's file name.
 */
export function playwrightConfigOf(command: string): string {
  return /--config[= ](\S+)/u.exec(command)?.[1] ?? DEFAULT_PLAYWRIGHT_CONFIG;
}

/**
 * The jobs that run Playwright and do not fail on a skipped check: each such job's last Playwright step must be followed by a step that runs the skip assertion on the JSON report its configuration writes. The step is unconditional, but after a check of the deployed site, which leaves no report when it had no build of the commit's to check, it may depend on that check having been made.
 * @param definitions - The workflow's jobs, by identifier.
 * @param reports - The JSON report each configuration writes, by the configuration's file name.
 * @returns For each offending job, its identifier and why.
 */
export function skipAssertionGaps(
  definitions: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
  reports: Readonly<Record<string, string>>,
): readonly string[] {
  const gaps: string[] = [];
  for (const [id, job] of definitions) {
    const steps = Array.isArray(job.steps) ? job.steps.filter(isRecord) : [];
    const commands = steps.map((step) => (typeof step.run === "string" ? step.run : ""));
    const last = commands.findLastIndex(runsPlaywright);
    if (last === -1) {
      continue;
    }
    const config = playwrightConfigOf(commands[last] ?? "");
    const report = reports[config];
    if (report === undefined) {
      gaps.push(`${id}: runs ${config}, whose JSON report is not known`);
      continue;
    }
    const expected = `${SKIP_ASSERTION} ${report}`;
    const conditions: readonly unknown[] = [
      undefined,
      ...((commands[last] ?? "").startsWith(LIVE_CHECK)
        ? [`\${{ steps.${String(steps[last]?.id)}.outputs.checked == 'true' }}`]
        : []),
    ];
    const asserted = steps
      .slice(last + 1)
      .some(
        (step) =>
          step.run === expected &&
          conditions.includes(step.if) &&
          step["continue-on-error"] === undefined,
      );
    if (!asserted) {
      gaps.push(`${id}: no \`${expected}\` that always follows its Playwright run`);
    }
  }

  return gaps;
}

/** The step that has the operating system keep the stack of a browser process that crashes. */
export const ARM_CRASHES = "node scripts/browser-crashes.ts arm";

/** The step that writes those stacks as text, into the directory a failed job uploads. */
export const COLLECT_CRASHES = "node scripts/browser-crashes.ts collect test-results/crash-reports";

/** The condition of a step that keeps a job's evidence: it failed, or its timeout cancelled it. */
export const WHEN_NOT_PASSED = "${{ !success() }}";

/**
 * The jobs that run Playwright and would lose the stack of a browser process that crashed: each must arm the capture before its first Playwright step, collect the reports after its last whenever it did not pass and before it uploads them, and, in a container, be privileged, since the capture sets the kernel's own core pattern.
 * @param definitions - The workflow's jobs, by identifier.
 * @returns For each offending job, its identifier and why.
 */
export function crashCaptureGaps(
  definitions: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
): readonly string[] {
  return [...definitions].flatMap(([id, job]) => {
    const steps = Array.isArray(job.steps) ? job.steps.filter(isRecord) : [];
    const runs = (step: Readonly<Record<string, unknown>>): boolean =>
      typeof step.run === "string" && runsPlaywright(step.run);
    const first = steps.findIndex(runs);
    if (first === -1) {
      return [];
    }
    const armed = steps
      .slice(0, first)
      .some(
        (step) =>
          step.run === ARM_CRASHES &&
          step.if === undefined &&
          step["continue-on-error"] === undefined,
      );
    const after = steps.slice(steps.findLastIndex(runs) + 1);
    const collected = after.findIndex(
      (step) => step.run === COLLECT_CRASHES && step.if === WHEN_NOT_PASSED,
    );
    const uploaded = after.findIndex(
      (step) =>
        typeof step.uses === "string" &&
        step.uses.startsWith("actions/upload-artifact@") &&
        step.if === WHEN_NOT_PASSED &&
        isRecord(step.with) &&
        String(step.with.path).split("\n").includes("test-results"),
    );
    const options = isRecord(job.container) ? String(job.container.options) : undefined;

    return [
      ...(armed ? [] : [`${id}: no unconditional \`${ARM_CRASHES}\` before its Playwright run`]),
      ...(collected === -1
        ? [`${id}: no \`${COLLECT_CRASHES}\` when it did not pass, after its Playwright run`]
        : []),
      ...(uploaded === -1 || uploaded < collected
        ? [`${id}: does not upload test-results after collecting the crash reports`]
        : []),
      ...(options === undefined || /--privileged\b/u.test(options)
        ? []
        : [`${id}: its container is not privileged, so the core pattern cannot be set`]),
    ];
  });
}
