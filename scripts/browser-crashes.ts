import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  LINUX_DUMPS,
  crashingCommand,
  gdbArguments,
  isReportOf,
  processDeaths,
} from "./browser-crash-reports.ts";

/**
 * Keeps the stack of a browser process that crashes in a CI job, which Playwright reports only as "Target crashed".
 *
 * Usage: `node scripts/browser-crashes.ts arm` before the browser checks, and `node scripts/browser-crashes.ts collect <directory>` after they failed, which writes one text report for each process that crashed in between. Only text leaves the job: a memory dump holds the process's memory, and the artefacts of a public repository are public.
 *
 * - Linux: the kernel writes a crashed process's core to a file, whose stacks `collect` prints with gdb. Left alone, a runner pipes the core to systemd-coredump, which keeps it out of the container's reach and reads the browser's gigabytes of untouched address space as zeroes; the process does not end until that is done, so a crashed page looks like one that hangs for longer than a check waits. A file skips what was never touched. This needs a privileged container, since the pattern is the kernel's own.
 * - macOS: the system writes a report of its own a while after the process ended, so `collect` crashes a process itself and waits for that report, which comes after those already due.
 * - Windows: Windows Error Reporting writes a minidump, whose stacks `collect` prints with cdb. Node turns the reporting off for itself and every process it starts, so a watcher turns it on again in the browser's processes (`browser-error-mode.ps1`).
 *
 * A process killed from outside (SIGKILL) leaves no core: the kernel's log names one its out-of-memory killer ended, and `collect` keeps those lines.
 */

/** Where the kernel writes a crashed process's core on Linux, and Windows Error Reporting its dump on Windows. */
const DUMPS = process.platform === "linux" ? LINUX_DUMPS : join(tmpdir(), "browser-crash-dumps");
/** Written when the job was armed: a macOS report newer than it is of a process that crashed since. */
const ARMED = join(tmpdir(), "browser-crashes-armed");
/** Where macOS writes its reports: the user's processes', and the system's, which name the processes ended for want of memory. */
const MACOS_REPORTS = [
  join(homedir(), "Library/Logs/DiagnosticReports"),
  "/Library/Logs/DiagnosticReports",
];
/** What the watcher of the browser's processes on Windows prints, and why it ended if it did. */
const WATCHER_LOG = join(tmpdir(), "browser-error-mode.log");
const WATCHER_ERRORS = join(tmpdir(), "browser-error-mode.err");
/** How long macOS may take to write the report of a process that crashed: a report took about twenty seconds on a runner, so this only guards against a hang. */
const MACOS_REPORT_MS = 180_000;
/** How often the wait for that report looks, in milliseconds. */
const POLL_MS = 1000;
/** How long printing one dump's stacks may take, in milliseconds; this only guards against a debugger that waits for input. */
const DEBUGGER_MS = 300_000;
/** The most a debugger may print, in bytes: every thread's stack, bounded per thread. */
const DEBUGGER_BYTES = 67_108_864;
/** The console debugger of the Windows SDK, which GitHub's Windows runners hold. */
const CDB = String.raw`C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe`;
/** Windows Error Reporting's settings for the dumps it keeps on the machine. */
const LOCAL_DUMPS = String.raw`HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps`;

/**
 * Runs a command to its end.
 * @param command - The command.
 * @param args - Its arguments.
 * @returns What it printed, on both streams.
 * @throws When it cannot start, is stopped by the time limit or exits with an error.
 */
function run(command: string, args: readonly string[]): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: DEBUGGER_BYTES,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: DEBUGGER_MS,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${command} exited with ${String(result.status ?? result.signal)}: ${result.stderr}`,
    );
  }

  return `${result.stdout}${result.stderr}`;
}

/**
 * Makes a process crash, as a browser's does, by aborting itself.
 * @returns The process's identifier.
 */
function crashOne(): number {
  return spawnSync(process.execPath, ["-e", "process.abort()"], { stdio: "ignore" }).pid;
}

/** Points the kernel at {@link DUMPS} and checks, on a process crashed for it, that a core arrives there. */
function armLinux(): void {
  mkdirSync(DUMPS, { recursive: true });
  // The name of the thread that crashed, the process and the time.
  writeFileSync("/proc/sys/kernel/core_pattern", join(DUMPS, "%e.%p.%t"));
  const pid = crashOne();
  const [core, ...others] = readdirSync(DUMPS);
  if (core === undefined || others.length > 0 || !core.includes(`.${String(pid)}.`)) {
    throw new Error(
      `a process crashed to test the capture left ${JSON.stringify([core, ...others])} in ${DUMPS}, not its own core`,
    );
  }
  rmSync(join(DUMPS, core));
}

/** Has Windows Error Reporting keep a minidump of every process that crashes, and starts the watcher that lets the browser's processes reach it. */
function armWindows(): void {
  mkdirSync(DUMPS, { recursive: true });
  run("reg", ["add", LOCAL_DUMPS, "/v", "DumpFolder", "/t", "REG_EXPAND_SZ", "/d", DUMPS, "/f"]);
  // A minidump, which holds every thread's stack and not the heap.
  run("reg", ["add", LOCAL_DUMPS, "/v", "DumpType", "/t", "REG_DWORD", "/d", "1", "/f"]);
  // Started by PowerShell in a hidden console of its own, since it must outlive this process and this step: a child of Node's ends with Node, and PowerShell does not run detached from any console. The runner ends it with the job.
  const watcher = join(import.meta.dirname, "browser-error-mode.ps1");
  const start = `Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File "${watcher}"' -RedirectStandardOutput '${WATCHER_LOG}' -RedirectStandardError '${WATCHER_ERRORS}'`;
  // Its output is not read, since the watcher inherits the pipe and would hold it open.
  const { status } = spawnSync("powershell", ["-NoProfile", "-Command", start], {
    stdio: "ignore",
  });
  if (status !== 0) {
    throw new Error(`the watcher of the browser's processes did not start: ${String(status)}`);
  }
}

/**
 * Prints the stacks of every core the kernel wrote, and the kernel's own account of the processes that died.
 * @param directory - Where the reports go.
 */
function collectLinux(directory: string): void {
  const cores = readdirSync(DUMPS);
  if (cores.length > 0) {
    // The image holds no debugger, and only a job that already failed on a crash needs one.
    run("apt-get", ["update"]);
    run("apt-get", ["install", "--yes", "--no-install-recommends", "gdb"]);
  }
  for (const name of cores) {
    const core = join(DUMPS, name);
    const program = crashingCommand(run("gdb", ["--batch", "--core", core]));
    writeFileSync(join(directory, `${name}.txt`), run("gdb", gdbArguments(program, core)));
  }
  const deaths = processDeaths(run("dmesg", ["--time-format", "iso"]));
  if (deaths.length > 0) {
    writeFileSync(join(directory, "kernel.txt"), `${deaths.join("\n")}\n`);
  }
}

/**
 * Copies every report macOS wrote since the job was armed, once those due have been written.
 * @param directory - Where the reports go.
 */
async function collectMacos(directory: string): Promise<void> {
  const armedAt = statSync(ARMED).mtimeMs;
  const reports = (): string[] =>
    MACOS_REPORTS.flatMap((folder) =>
      readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(folder, entry.name)),
    ).filter((path) => statSync(path).mtimeMs >= armedAt);
  const pid = crashOne();
  const isOwn = (path: string): boolean =>
    path.endsWith(".ips") && isReportOf(readFileSync(path, "utf8"), pid);
  const giveUpAt = Date.now() + MACOS_REPORT_MS;
  const ownReport = async (): Promise<string> => {
    const own = reports().find(isOwn);
    if (own !== undefined) {
      return own;
    }
    if (Date.now() > giveUpAt) {
      throw new Error("macOS wrote no report of a process crashed to test the capture");
    }
    await sleep(POLL_MS);

    return ownReport();
  };
  const own = await ownReport();
  for (const path of reports()) {
    if (path !== own) {
      copyFileSync(path, join(directory, basename(path)));
    }
  }
}

/**
 * Prints the stacks of every minidump Windows Error Reporting wrote, and which processes the watcher let it see.
 * @param directory - Where the reports go.
 */
function collectWindows(directory: string): void {
  copyFileSync(WATCHER_LOG, join(directory, "watched.txt"));
  copyFileSync(WATCHER_ERRORS, join(directory, "watcher-errors.txt"));
  for (const name of readdirSync(DUMPS)) {
    writeFileSync(
      join(directory, `${name}.txt`),
      // The exception, its registers and stack, then every thread's.
      run(CDB, ["-z", join(DUMPS, name), "-c", ".exr -1; .ecxr; kn 60; ~*kn 25; lm; q"]),
    );
  }
}

const [action, directory] = process.argv.slice(2);
if (action === "arm") {
  if (process.platform === "linux") {
    armLinux();
  } else if (process.platform === "win32") {
    armWindows();
  }
  writeFileSync(ARMED, "");
} else if (action === "collect" && directory !== undefined) {
  mkdirSync(directory, { recursive: true });
  if (!existsSync(ARMED)) {
    console.log("the job failed before its browser checks");
  } else if (process.platform === "linux") {
    collectLinux(directory);
  } else if (process.platform === "win32") {
    collectWindows(directory);
  } else {
    await collectMacos(directory);
  }
  console.log(`crash reports: ${readdirSync(directory).join(", ") || "none"}`);
} else {
  throw new Error("usage: node scripts/browser-crashes.ts arm | collect <directory>");
}
