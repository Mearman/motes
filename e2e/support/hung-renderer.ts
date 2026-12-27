import { readFileSync, readdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { LINUX_DUMPS } from "../../scripts/browser-crash-reports.ts";

/** The process that runs a WebKit page's script on Linux, by the name the kernel keeps of it. */
const WEB_PROCESS = "WPEWebProcess";
/** Where the kernel is told to write the core of a process that crashes. */
const CORE_PATTERN = "/proc/sys/kernel/core_pattern";
/** How long the kernel may take to write a core, in milliseconds: one of a page of the app takes under a second, so this only guards against a hang. */
const DUMP_MS = 30_000;
const POLL_MS = 100;

/** A running process, as the kernel lists it. */
export interface RunningProcess {
  readonly name: string;
  readonly parent: number;
  readonly pid: number;
}

/**
 * Reads a process from the line the kernel keeps of it (`/proc/<pid>/stat`): its identifier, its name in brackets, which can itself hold spaces and brackets, its state and its parent.
 * @param line - The line.
 * @returns The process, or undefined for a line of another form.
 */
export function parseProcess(line: string): RunningProcess | undefined {
  const { name, parent, pid } =
    /^(?<pid>\d+) \((?<name>.*)\) \S (?<parent>\d+) /su.exec(line)?.groups ?? {};

  return name === undefined || parent === undefined || pid === undefined
    ? undefined
    : { name, parent: Number(parent), pid: Number(pid) };
}

/**
 * The processes of a name that a process started, directly or through others.
 * @param processes - The processes to look among.
 * @param root - The process that started them.
 * @param name - Their name.
 * @returns Their identifiers.
 */
export function descendantsNamed(
  processes: readonly RunningProcess[],
  root: number,
  name: string,
): readonly number[] {
  return processes
    .filter(({ parent }) => parent === root)
    .flatMap((child) => [
      ...(child.name === name ? [child.pid] : []),
      ...descendantsNamed(processes, child.pid, name),
    ]);
}

/**
 * The processes running now. One that ends while the list is read is left out.
 * @returns The processes.
 */
function runningProcesses(): readonly RunningProcess[] {
  return readdirSync("/proc")
    .filter((entry) => /^\d+$/u.test(entry))
    .flatMap((pid) => {
      try {
        const found = parseProcess(readFileSync(`/proc/${pid}/stat`, "utf8"));

        return found === undefined ? [] : [found];
      } catch {
        return [];
      }
    });
}

/**
 * Whether the machine keeps the core of a process that crashes where `scripts/browser-crashes.ts` reads it, which a CI job arms and a developer's machine does not.
 * @returns True when it does.
 */
export function keepsCores(): boolean {
  return (
    process.platform === "linux" && readFileSync(CORE_PATTERN, "utf8").startsWith(`${LINUX_DUMPS}/`)
  );
}

/**
 * Ends the WebKit page processes of this test worker's browser with an abort, so the system keeps the stack of every thread of a page that stopped answering, which nothing outside the process can otherwise see. Each Playwright worker runs its own browser as its child, so the pages of the other workers are left alone. Waits until the processes are gone, as closing the browser before then would cut their cores short.
 * @returns The processes ended, none where the machine keeps no cores, since the abort would then leave nothing.
 * @throws When a process outlives the wait.
 */
export async function abortWebProcesses(): Promise<readonly number[]> {
  if (!keepsCores()) {
    return [];
  }
  const running = (): readonly number[] =>
    descendantsNamed(runningProcesses(), process.pid, WEB_PROCESS);
  const aborted = running();
  for (const pid of aborted) {
    process.kill(pid, "SIGABRT");
  }
  const giveUpAt = Date.now() + DUMP_MS;
  const gone = async (): Promise<void> => {
    const left = running().filter((pid) => aborted.includes(pid));
    if (left.length === 0) {
      return;
    }
    if (Date.now() > giveUpAt) {
      throw new Error(`the page processes ${left.join(", ")} outlived their abort`);
    }
    await sleep(POLL_MS);

    return gone();
  };
  await gone();

  return aborted;
}
