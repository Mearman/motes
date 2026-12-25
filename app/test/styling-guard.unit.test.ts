import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { unrootedGlobalStyles } from "./support/global-styles.ts";

/** The app's root, which the allowlist's paths are relative to. */
const APP = join(import.meta.dirname, "..");
const SOURCES = join(APP, "src");
/** The styling the migration has not reached yet: one path per line, `#` for a comment. */
const ALLOWLIST = join(import.meta.dirname, "legacy-styles.txt");

/** The one place colour literals live: the theme and its palette data. */
const THEME_DIRECTORY = "src/theme/";

/** A colour written out: a hex colour, or a functional colour whose first channel is a number rather than an interpolated value. */
const HEX_COLOUR = /(?<![\w&#])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])/iu;
const FUNCTIONAL_COLOUR = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/iu;
/** An inline style object, which must take no colour: colours come from the theme's classes and props. */
const INLINE_STYLE = /style=\{\{([^}]*)\}\}/gu;
/** A colour property given a colour keyword, such as `color: "red"`; a value computed from palette data is not a literal. */
const NAMED_COLOUR =
  /\b(?:colou?r|background(?:Color)?|fill|stroke|border\w*|outline\w*|\w*[Ss]hadow)\s*:\s*["'`][a-z]+["'`]/u;
/** Imports of styling systems other than Mantine and vanilla-extract. */
const OTHER_STYLING =
  /from\s+["'](?:styled-components|@emotion\/[\w-]+|tailwindcss[\w/-]*|@stitches\/[\w-]+|goober|@linaria\/[\w-]+|sass|styled-jsx[\w/-]*)["']|["'][^"']+\.module\.(?:css|scss|sass|less)["']/u;
/** A stylesheet imported by path; a package's own stylesheet (`@mantine/core/styles.css`) is not one of the app's. */
const LOCAL_STYLESHEET_IMPORT = /import\s+["'](\.{1,2}\/[^"']+\.(?:css|scss|sass|less))["']/gu;

/**
 * The text a pattern's first group captured.
 * @param match - A match of a pattern with one group.
 * @returns The group's text.
 * @throws Error when the group did not take part, which these patterns never allow.
 */
function captured(match: RegExpMatchArray): string {
  const [, group] = match;
  if (group === undefined) {
    throw new Error(`the pattern matched ${match[0]} without its group`);
  }

  return group;
}

/** The allowlist's entries. */
function allowlist(): readonly string[] {
  return readFileSync(ALLOWLIST, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/** Every file below a directory, as paths relative to the app. */
function files(directory: string): readonly string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(APP, join(entry.parentPath, entry.name)));
}

/** The app's source files with the text of each, leaving out the allowlisted ones. */
function sources(): readonly { readonly path: string; readonly text: string }[] {
  const allowed = new Set(allowlist());

  return files(SOURCES)
    .filter((path) => !allowed.has(path))
    .map((path) => ({ path, text: readFileSync(join(APP, path), "utf8") }));
}

/** A notice, from its opening tag to its closing one. */
const NOTICE = /<Alert\b[\s\S]*?<\/Alert>/gu;
/** A notice that names the colour of an error or of a warning, ahead of the elements it holds. */
const COLOURED_NOTICE = /^<Alert\b[^<>]*\bcolor="(?:red|yellow)"/u;

const CODE = /\.(?:ts|tsx)$/u;

describe("styling guard", () => {
  it("lists only files that exist, so a migrated file must leave the allowlist", () => {
    expect(allowlist().filter((path) => !existsSync(join(APP, path)))).toEqual([]);
  });

  it("allows nothing: the whole app is on Mantine and vanilla-extract", () => {
    expect(allowlist()).toEqual([]);
  });

  it("keeps stylesheets to the allowlist: every other style is vanilla-extract", () => {
    const stylesheets = sources()
      .map((source) => source.path)
      .filter((path) => /\.(?:css|scss|sass|less)$/u.test(path));
    expect(stylesheets).toEqual([]);
  });

  it("imports no stylesheet but the allowlisted ones and packages' own", () => {
    const allowed = new Set(allowlist());
    const imported = sources()
      .filter((source) => CODE.test(source.path))
      .flatMap((source) =>
        [...source.text.matchAll(LOCAL_STYLESHEET_IMPORT)].map((match) =>
          relative(APP, join(APP, source.path, "..", captured(match))),
        ),
      )
      .filter((path) => !allowed.has(path));
    expect(imported).toEqual([]);
  });

  it("uses no styling system but Mantine and vanilla-extract", () => {
    expect(
      sources()
        .filter((source) => OTHER_STYLING.test(source.text))
        .map((source) => source.path),
    ).toEqual([]);
  });

  it("writes colours only in the theme", () => {
    expect(
      sources()
        .filter((source) => CODE.test(source.path) && !source.path.startsWith(THEME_DIRECTORY))
        .filter((source) => HEX_COLOUR.test(source.text) || FUNCTIONAL_COLOUR.test(source.text))
        .map((source) => source.path),
    ).toEqual([]);
  });

  it("gives no inline style a colour", () => {
    const flagged = sources()
      .filter((source) => source.path.endsWith(".tsx"))
      .flatMap((source) =>
        [...source.text.matchAll(INLINE_STYLE)]
          .map(captured)
          .filter(
            (body) =>
              HEX_COLOUR.test(body) || FUNCTIONAL_COLOUR.test(body) || NAMED_COLOUR.test(body),
          )
          .map((body) => `${source.path}: style={{${body}}}`),
      );
    expect(flagged).toEqual([]);
  });

  it("draws every notice that carries the warning triangle in the colour of an error or a warning, never the accent's", () => {
    const warnings = sources()
      .filter((source) => source.path.endsWith(".tsx"))
      .flatMap((source) =>
        [...source.text.matchAll(NOTICE)]
          .map(([notice]) => ({ notice, path: source.path }))
          .filter(({ notice }) => notice.includes("IconAlertTriangle")),
      );
    expect(warnings.length).toBeGreaterThan(0);
    expect(
      warnings.filter(({ notice }) => !COLOURED_NOTICE.test(notice)).map(({ path }) => path),
    ).toEqual([]);
  });

  it("proves every global style's selector starts from one of the app's own classes", () => {
    const styleFiles = sources().filter((source) => source.path.endsWith(".css.ts"));
    expect(styleFiles.length).toBeGreaterThan(0);
    const flagged = unrootedGlobalStyles(styleFiles).map(
      (style) => `${style.path}:${String(style.line)}: ${style.selector}`,
    );
    expect(flagged).toEqual([]);
  });

  it("recognises every way a global style can reach beyond the app's own classes", () => {
    const text = readFileSync(
      join(import.meta.dirname, "fixtures", "global-style", "forms.css.ts.txt"),
      "utf8",
    );
    const marked = (marker: string): number[] =>
      text.split("\n").flatMap((line, index) => (line.endsWith(`// ${marker}`) ? [index + 1] : []));
    const lines = unrootedGlobalStyles([{ path: "src/forms.css.ts", text }]).map(
      (style) => style.line,
    );
    expect([...new Set(lines)]).toEqual(marked("flagged"));
  });

  it("follows a class imported from another style file", () => {
    const styleFiles = [
      {
        path: "src/page.css.ts",
        text: 'import { style } from "@vanilla-extract/css";\nexport const page = style({});\n',
      },
      {
        path: "src/other/view.css.ts",
        text: 'import { globalStyle } from "@vanilla-extract/css";\nimport { page } from "../page.css.ts";\nglobalStyle(page, {});\nglobalStyle(`${page} p`, {});\n',
      },
    ];
    expect(unrootedGlobalStyles(styleFiles)).toEqual([]);
  });
});
