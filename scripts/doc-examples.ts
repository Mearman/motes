/**
 * The programs the documentation shows: what a reader saves, the command that runs it and what it prints.
 */

/** The languages whose blocks are programs to run, by the name their fence gives. */
const PROGRAMS: readonly string[] = ["js", "ts", "python", "rust"];
/** The file a reader saves the code as: "Save this as `x.ts`", or "replace `src/main.rs` with the code below". */
const SAVED = /(?:\bas|\breplace) `(?<file>[\w./-]+\.(?:mjs|py|rs|ts))`/u;
/** The command that runs a saved program. */
const COMMAND = /`(?<command>(?:node|python|cargo run)(?: [\w./ -]+)?)`/u;
/** A file of the repository the text links to, which the reader puts beside the program. */
const BESIDE = /\bbeside .*?\]\((?<path>[^)#]+)\)/u;
/** The words that introduce what a program prints. */
const PRINTS = /\bprints:\n*$/u;

/** One program of a page. */
export interface Example {
  /** The program's text, each line ended by a newline. */
  readonly code: string;
  /** The command that runs it, its words separated by spaces. */
  readonly command: string;
  /** The file it is saved as, relative to the project it runs in. */
  readonly file: string;
  /** The file of the repository it reads, relative to the page, or undefined when it reads none. */
  readonly input: string | undefined;
  /** The language its fence names. */
  readonly language: string;
  /** The line of the page its fence is on, from 1. */
  readonly line: number;
  /** What it prints, each line ended by a newline. */
  readonly output: string;
}

/** What a page holds: its programs, and what is missing from those a reader could not run and check. */
export interface PageExamples {
  readonly examples: readonly Example[];
  readonly faults: readonly string[];
}

/** A fenced block, with the text between it and the block or the heading before it. */
interface Block {
  readonly before: string;
  readonly body: string;
  readonly language: string;
  readonly line: number;
  /** Whether a heading stands between the block and the one before it. */
  readonly opens: boolean;
}

/**
 * The fenced blocks of a page in order, then an empty one for the text after the last.
 * @param page - The page.
 * @returns The blocks.
 */
function blocksOf(page: string): readonly Block[] {
  const blocks: Block[] = [];
  let before = "";
  let opens = true;
  let body: string | undefined;
  let language = "";
  let line = 0;
  for (const [index, text] of page.split("\n").entries()) {
    if (body !== undefined) {
      if (text === "```") {
        blocks.push({ before, body, language, line, opens });
        before = "";
        opens = false;
        body = undefined;
      } else {
        body += `${text}\n`;
      }
    } else if (text.startsWith("```")) {
      language = text.slice("```".length);
      line = index + 1;
      body = "";
    } else if (/^#{1,6} /u.test(text)) {
      before = "";
      opens = true;
    } else {
      before += `${text}\n`;
    }
  }
  blocks.push({ before, body: "", language: "", line: 0, opens });

  return blocks;
}

/**
 * Reads the programs a page shows. Each must say, in the text just before it, which file to save it as, and there or just after it, which command runs it; and a `text` block that the words "prints:" introduce must follow it with what it prints.
 * @param page - The page's text.
 * @returns The programs, and one line for each thing a program lacks.
 */
export function examplesOf(page: string): PageExamples {
  const examples: Example[] = [];
  const faults: string[] = [];
  const blocks = blocksOf(page);
  for (const [index, block] of blocks.entries()) {
    if (!PROGRAMS.includes(block.language)) {
      continue;
    }
    const next = blocks[index + 1];
    const after = next === undefined || next.opens ? undefined : next;
    const file = SAVED.exec(block.before)?.groups?.file;
    const command = COMMAND.exec(block.before + (after?.before ?? ""))?.groups?.command;
    const shown = after?.language === "text" && PRINTS.test(after.before) ? after.body : undefined;
    if (file === undefined || command === undefined || shown === undefined) {
      const lacks = [
        ...(file === undefined ? ["the file to save it as"] : []),
        ...(command === undefined ? ["the command that runs it"] : []),
        ...(shown === undefined ? ["what it prints"] : []),
      ];
      faults.push(
        `the ${block.language} program at line ${String(block.line)} lacks ${lacks.join(", ")}`,
      );
    } else {
      examples.push({
        code: block.body,
        command,
        file,
        input: BESIDE.exec(block.before)?.groups?.path,
        language: block.language,
        line: block.line,
        output: shown,
      });
    }
  }

  return { examples, faults };
}
